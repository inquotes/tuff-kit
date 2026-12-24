import com.google.gson.Gson;
import java.io.BufferedWriter;
import java.lang.invoke.MethodHandles;
import java.lang.invoke.MethodType;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import java.util.function.BooleanSupplier;
import net.minecraft.SharedConstants;
import net.minecraft.commands.arguments.blocks.BlockStateParser;
import net.minecraft.core.BlockPos;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.core.registries.Registries;
import net.minecraft.gametest.framework.GameTestServer;
import net.minecraft.nbt.*;
import net.minecraft.resources.Identifier;
import net.minecraft.server.Bootstrap;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.packs.repository.ServerPacksSource;
import net.minecraft.world.Container;
import net.minecraft.world.Difficulty;
import net.minecraft.world.entity.*;
import net.minecraft.world.item.Item;
import net.minecraft.world.level.ChunkPos;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.storage.LevelStorageSource;

/** The version-dependent part of tuff-kit simulate. Runs only in a new temporary directory. */
public class Simulation {
    record Plan(int[] origin, int[] size, String[] states, int[] cells, double[][] positions,
                int[][] containers, String[] items, String watch, int[] sampleTicks) {}
    record Occupant(Entity entity, Entity vehicle) {}
    record Sample(int tick, long clock, int[] counts, int seen, int[] ages) {}
    record Spawn(int tick, UUID uuid, int[] pos) {}

    static final Gson JSON = new Gson();
    static final int FLAGS = Block.UPDATE_CLIENTS | Block.UPDATE_KNOWN_SHAPE;
    final ServerLevel world;
    final Plan plan;
    final BlockPos origin;
    final List<Occupant> occupants = new ArrayList<>();
    final Set<UUID> seen = new HashSet<>();
    final EntityType<?> watch;
    final List<Item> items;

    Simulation(ServerLevel world, Plan plan) {
        this.world = world;
        this.plan = plan;
        origin = new BlockPos(plan.origin[0], plan.origin[1], plan.origin[2]);
        watch = plan.watch == null ? null : BuiltInRegistries.ENTITY_TYPE.getOptional(Identifier.parse(plan.watch)).orElseThrow();
        items = Arrays.stream(plan.items).map(id -> BuiltInRegistries.ITEM.getOptional(Identifier.parse(id))
                .orElseThrow(() -> new IllegalArgumentException("Unknown item " + id))).toList();
    }

    BlockPos cell(int i) {
        int width = plan.size[0], depth = plan.size[2];
        return origin.offset(i % width, i / width / depth, i / width % depth);
    }

    void place() throws Exception {
        var lookup = world.registryAccess().lookupOrThrow(Registries.BLOCK);
        var states = new ArrayList<BlockState>();
        for (String state : plan.states) states.add(BlockStateParser.parseForBlock(lookup, state, false).blockState());
        for (int x = -16; x < 32; x++) for (int z = -16; z < 32; z++)
            world.setBlock(new BlockPos(x, 99, z), Blocks.STONE.defaultBlockState(), FLAGS);
        for (int i = 0; i < plan.cells.length; i++) {
            var state = states.get(plan.cells[i]);
            if (!state.isAir()) world.setBlock(cell(i), state, FLAGS);
        }
        for (int i = 0; i < plan.cells.length; i++) {
            var pos = cell(i);
            var state = world.getBlockState(pos);
            if (state != states.get(plan.cells[i])) throw new IllegalStateException("Block mismatch at " + pos);
            var fluid = state.getFluidState();
            if (!fluid.isEmpty()) world.scheduleTick(pos, fluid.getType(), fluid.getType().getTickDelay(world));
        }

        // Keep typed NBT (including rotations, names and nested Passengers) intact.
        var root = NbtIo.readCompressed(Path.of("input.litematic"), NbtAccounter.unlimitedHeap());
        var regions = root.getCompound("Regions").orElseThrow();
        var region = regions.getCompound(regions.keySet().iterator().next()).orElseThrow();
        for (String key : List.of("TileEntities", "PendingBlockTicks", "PendingFluidTicks"))
            if (!region.getListOrEmpty(key).isEmpty()) throw new IllegalArgumentException("Unsupported " + key);
        var tags = region.getListOrEmpty("Entities");
        if (tags.size() != plan.positions.length) throw new IllegalStateException("Missing entity");
        for (int i = 0; i < tags.size(); i++) {
            var tag = tags.getCompound(i).orElseThrow();
            var e = EntityType.loadEntityRecursive(tag, world, new EntitySpawnRequest(EntitySpawnReason.LOAD, false),
                    EntityProcessor.NOP);
            var p = plan.positions[i];
            if (e == null) throw new IllegalStateException("Cannot load " + tag);
            e.snapTo(origin.getX() + p[0], origin.getY() + p[1], origin.getZ() + p[2], e.getYRot(), e.getXRot());
            register(e, tag);
            if (!world.tryAddFreshEntityWithPassengers(e)) throw new IllegalStateException("Cannot add " + e);
        }
        // Existing entities are never production events.
        if (watch != null) for (Entity e : world.getAllEntities()) if (e.getType() == watch) seen.add(e.getUUID());
    }

    void register(Entity e, CompoundTag tag) {
        var passengers = tag.getListOrEmpty("Passengers");
        if (!BuiltInRegistries.ENTITY_TYPE.getKey(e.getType()).equals(Identifier.parse(tag.getString("id").orElseThrow()))
                || passengers.size() != e.getPassengers().size()) throw new IllegalStateException("Incomplete entity " + tag);
        occupants.add(new Occupant(e, e.getVehicle()));
        System.out.println("Placed " + e + " riding " + e.getVehicle());
        for (int i = 0; i < passengers.size(); i++) {
            var rider = e.getPassengers().get(i);
            e.positionRider(rider);
            register(rider, passengers.getCompound(i).orElseThrow());
        }
    }

    boolean ready() {
        for (int x = -1; x <= 1; x++) for (int z = -1; z <= 1; z++) {
            var chunk = new ChunkPos(x, z);
            if (!world.getChunkSource().isPositionTicking(chunk.pack()) || !world.areEntitiesActuallyLoadedAndTicking(chunk))
                return false;
        }
        return true;
    }

    Sample sample(int tick, int spawns) {
        if (world.getDifficulty() != Difficulty.NORMAL || !world.players().isEmpty())
            throw new IllegalStateException("Unexpected difficulty or players at " + tick);
        if (!ready()) throw new IllegalStateException("Inactive chunk at " + tick);
        int[] ages = new int[occupants.size()];
        for (int i = 0; i < ages.length; i++) {
            var original = occupants.get(i);
            Entity e = original.entity;
            if (!e.isAlive() || e.getVehicle() != original.vehicle)
                throw new IllegalStateException("Lost occupant or mount at " + tick + ": " + e);
            ages[i] = e.tickCount;
        }
        int[] counts = new int[items.size()];
        for (int[] point : plan.containers) {
            var pos = origin.offset(point[0], point[1], point[2]);
            if (!(world.getBlockEntity(pos) instanceof Container container))
                throw new IllegalStateException("Missing container at " + pos);
            for (int i = 0; i < counts.length; i++) counts[i] += container.countItem(items.get(i));
        }
        return new Sample(tick, world.getDefaultClockTime(), counts, spawns, ages);
    }

    void run(GameTestServer server, BufferedWriter out) throws Throwable {
        // Invoke the vanilla tick without GameTest's automatic suite completion and shutdown.
        var lookup = MethodHandles.privateLookupIn(GameTestServer.class, MethodHandles.lookup());
        var step = lookup.findSpecial(MinecraftServer.class, "tickServer",
                MethodType.methodType(void.class, BooleanSupplier.class), GameTestServer.class).bindTo(server);
        var poll = lookup.findVirtual(GameTestServer.class, "pollTask", MethodType.methodType(boolean.class)).bindTo(server);
        BooleanSupplier budget = () -> true;
        server.setDifficulty(Difficulty.NORMAL, true);
        System.out.println("GameTest seed " + world.getSeed());
        for (int x = -1; x <= 1; x++) for (int z = -1; z <= 1; z++) world.setChunkForced(x, z, true);
        // Accelerated ticks can outrun asynchronous chunk generation. Keep setup
        // separate from the experiment and fail if any chunk never activates.
        int next = 0, spawns = 0, tick = 0;
        for (int elapsed = 1; next < plan.sampleTicks.length; elapsed++) {
            step.invoke(budget);
            while (world.getChunkSource().pollTask() || (boolean) poll.invoke()) {}
            if (world.getDefaultClockTime() != elapsed) throw new IllegalStateException("Clock stalled at " + elapsed);
            if (tick == 0) {
                if (elapsed < 100) continue;
                if (!ready()) {
                    if (elapsed >= 2000) throw new IllegalStateException("Forced chunks failed to activate");
                    Thread.sleep(1);
                    continue;
                }
                place();
            }
            if (watch != null) for (Entity e : world.getAllEntities()) {
                if (e.getType() != watch || !seen.add(e.getUUID())) continue;
                var p = e.blockPosition().subtract(origin);
                out.write(JSON.toJson(new Spawn(tick, e.getUUID(), new int[]{p.getX(), p.getY(), p.getZ()})) + "\n");
                spawns++;
            }
            if (tick == plan.sampleTicks[next]) {
                out.write(JSON.toJson(sample(tick, spawns)) + "\n");
                out.flush();
                next++;
            }
            tick++;
        }
    }

    public static void main(String[] args) throws Throwable {
        SharedConstants.tryDetectVersion();
        Bootstrap.bootStrap();
        var plan = JSON.fromJson(Files.readString(Path.of("plan.json")), Plan.class);
        var disk = LevelStorageSource.createDefault(Files.createTempDirectory(Path.of("."), "world-"))
                .validateAndCreateAccess("simulation");
        var packs = ServerPacksSource.createPackRepository(disk);
        try (var server = GameTestServer.create(Thread.currentThread(), disk, packs, Optional.empty(), false, 1);
             var out = Files.newBufferedWriter(Path.of(args[0]))) {
            var lookup = MethodHandles.privateLookupIn(GameTestServer.class, MethodHandles.lookup());
            boolean started = (boolean) lookup.findVirtual(GameTestServer.class, "initServer",
                    MethodType.methodType(boolean.class)).invoke(server);
            if (!started) throw new IllegalStateException("GameTest server failed to start");
            new Simulation(server.overworld(), plan).run(server, out);
        } catch (Throwable error) {
            error.printStackTrace();
            System.exit(1);
        }
        System.exit(0);
    }
}
