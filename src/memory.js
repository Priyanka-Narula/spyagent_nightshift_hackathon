import path from "node:path";
import { FileMemoryStore } from "@future-agi/omega-memory";

/** What happened on earlier attempts, kept across nights so a retried task does not repeat them. */
export function taskMemory(runsDir) {
  const store = new FileMemoryStore(path.join(runsDir, "memory.json"));
  return {
    async recall(taskId) {
      const records = await store.list("user");
      return records
        .filter((record) => record.tags.includes(taskId))
        .slice(-3)
        .map((record) => `- ${record.content}`);
    },
    async remember(taskId, content) {
      await store.put({ scope: "user", ownerId: "fixer", content, tags: [taskId], importance: 0.5 });
    },
  };
}
