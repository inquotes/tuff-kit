# The Build folder is the contract between the app and the agent

The desktop app and the agent that makes a Schematic never talk to each other directly. The app writes a Brief into a Build folder inside the Workspace. A Run (any agent, started any way) reads it, writes its build script and Schematic back into the same folder, and the app watches the folder and opens each new Schematic. The prompt the agent gets is a fixed line that points at the Brief; all the craft lives in the build skill and style guide, where it can be versioned and evaluated, not in the app.

## Considered Options

- **The app runs its own agent loop on a model API**: rejected, because it means rebuilding what Claude Code and Codex already do (editing files, running scripts, looking at Renders, retrying).
- **The app starts the agent CLI itself**: deferred, not rejected. For now I start the Run myself from a copied prompt; a "Run" button that starts `codex exec` or `claude -p` can be added later as an adapter on the same folder contract, which is also when spending OpenAI API credits comes in.
