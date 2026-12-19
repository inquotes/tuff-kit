import path from 'node:path';

/** What the lookup needs from the machine; injectable so tests never see the real home folder. */
export interface Machine {
  readonly platform: NodeJS.Platform;
  readonly home: string;
  readonly env: Readonly<Record<string, string | undefined>>;
}

export interface Candidate {
  readonly launcher: 'MultiMC' | 'Prism Launcher' | 'Minecraft Launcher';
  readonly path: string;
}

const paths = (machine: Machine) => (machine.platform === 'win32' ? path.win32 : path.posix);

/** An environment variable holding an absolute path, or the fallback (XDG requires absolute paths). */
function dirFromEnv(machine: Machine, name: string, fallback: string): string {
  const value = machine.env[name];
  return value && paths(machine).isAbsolute(value) ? value : fallback;
}

/** Where tuff-kit caches a Target version's files. Shared with other tuff-kit tools: keep in step with the README. */
export function cacheDirFor(version: string, machine: Machine): string {
  const p = paths(machine);
  const root =
    machine.platform === 'win32'
      ? dirFromEnv(machine, 'LOCALAPPDATA', p.join(machine.home, 'AppData', 'Local'))
      : dirFromEnv(machine, 'XDG_CACHE_HOME', p.join(machine.home, '.cache'));
  return p.join(root, 'tuff-kit', version);
}

/** Every place a launcher may keep this version's client jar, most likely first. */
export function launcherCandidates(version: string, machine: Machine): Candidate[] {
  const p = paths(machine);
  // MultiMC and Prism keep the vanilla jar as a Maven-style library.
  const library = (root: string) => p.join(root, 'libraries', 'com', 'mojang', 'minecraft', version, `minecraft-${version}-client.jar`);
  const official = (root: string) => p.join(root, 'versions', version, `${version}.jar`);

  if (machine.platform === 'win32') {
    // MultiMC is portable. Probe common locations without scanning the disk.
    const drive = machine.env.SystemDrive;
    const root = drive && /^[a-z]:$/i.test(drive) ? drive + '\\' : p.parse(machine.home).root;
    const appData = dirFromEnv(machine, 'APPDATA', p.join(machine.home, 'AppData', 'Roaming'));
    return [
      { launcher: 'Prism Launcher', path: library(p.join(appData, 'PrismLauncher')) },
      { launcher: 'Minecraft Launcher', path: official(p.join(appData, '.minecraft')) },
      { launcher: 'MultiMC', path: library(p.join(machine.home, 'MultiMC')) },
      { launcher: 'MultiMC', path: library(p.join(root, 'Apps', 'MultiMC')) },
    ];
  }
  const home = machine.home;
  const data = dirFromEnv(machine, 'XDG_DATA_HOME', p.join(home, '.local', 'share'));
  return [
    { launcher: 'Prism Launcher', path: library(p.join(data, 'PrismLauncher')) },
    { launcher: 'Prism Launcher', path: library(p.join(home, '.var', 'app', 'org.prismlauncher.PrismLauncher', 'data', 'PrismLauncher')) },
    { launcher: 'MultiMC', path: library(p.join(home, 'MultiMC')) },
    { launcher: 'MultiMC', path: library(p.join(data, 'multimc')) },
    { launcher: 'Minecraft Launcher', path: official(p.join(home, '.minecraft')) },
    { launcher: 'Minecraft Launcher', path: official(p.join(home, '.var', 'app', 'com.mojang.Minecraft', '.minecraft')) },
  ];
}
