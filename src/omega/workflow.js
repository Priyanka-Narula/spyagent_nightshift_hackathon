import {
  AgentWorkflowRunner,
  OmegaRuntime,
  ToolRegistry,
  defineWorkflow,
  inputStep,
  outputStep,
  tool,
  toolStep,
} from "@future-agi/omega-core";

const isFinished = (checkpoint) => checkpoint.phase !== "failed" && checkpoint.nextNodeIds.length === 0;

function buildRegistry(steps, log, label) {
  const registry = new ToolRegistry();
  for (const step of steps) {
    registry.register(
      tool({
        name: step.name,
        description: step.name,
        inputSchema: {},
        execute: async () => {
          log(`${label}.${step.name}`, "started");
          try {
            const summary = await step.run();
            log(`${label}.${step.name}`, "finished", { summary });
          } catch (error) {
            log(`${label}.${step.name}`, "failed", { error: error.message });
            throw error;
          }
          return { done: true };
        },
      }),
    );
  }
  return registry;
}

/**
 * Run steps as an Omega workflow, one per superstep. Omega awaits `onEvent`, so each checkpoint is
 * on disk before the next step starts. Given a saved checkpoint, finished steps are not run again;
 * the step that was running when the process died runs again, so every step must be repeatable.
 */
export async function runSteps({ agent, steps, checkpoint, saveCheckpoint, log, label = agent.id }) {
  if (checkpoint && isFinished(checkpoint)) return;
  const { workflow } = defineWorkflow({
    id: agent.id,
    name: agent.name,
    steps: [
      inputStep(),
      ...steps.map((step) => toolStep(step.name, step.name, { arguments: {} })),
      outputStep("final", { inputFrom: `nodes.${steps.at(-1).name}.content` }),
    ],
  });
  let failure;
  const runner = new AgentWorkflowRunner({
    runtime: new OmegaRuntime({ tools: buildRegistry(steps, log, label) }),
    // Steps are repeatable by design, so a re-run on resume is what we want.
    journal: false,
    onEvent: (event) => {
      if (event.kind === "workflow.checkpointed") saveCheckpoint(event.checkpoint);
      if (event.error) failure = event.error;
    },
  });
  const result = checkpoint
    ? await runner.resume(workflow, { input: checkpoint.state.input }, { checkpoint })
    : await runner.run(workflow, { input: { agent: agent.id } });
  if (result.status !== "succeeded") {
    throw new Error(failure ?? `${agent.name} workflow ended ${result.status}`);
  }
}
