import { useEffect, useState } from "react";
import { Button, InputArea, useKumoToastManager } from "@cloudflare/kumo";
import { Check } from "@phosphor-icons/react";
import { MAX_AGENT_INSTRUCTIONS_LENGTH } from "@gadgets/workshop-shared/api";
import { useAuthenticatedApi } from "../../AuthContext";
import { logRpcFailure } from "../../rpcErrors";

const PLACEHOLDER =
  "For example: Answer in German. Be brief and skip the small talk. I'm a developer, so show me the code you change.";

/**
 * The profile page's personal agent instructions: text the agent follows in every chat turn the
 * user starts, in any workspace.
 */
export const AgentInstructionsSettings = () => {
  const { authenticatedApi, currentUser, isCurrentUserConfirmed } = useAuthenticatedApi();
  const toasts = useKumoToastManager();
  // What the server holds, or null until it has been read.
  const [saved, setSaved] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  // Mid-reconnect, currentUser can still be the previous account while the API is the next one's.
  const userId = isCurrentUserConfirmed ? currentUser?.id : undefined;

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    setSaved(null);
    authenticatedApi.getAgentInstructions().then(instructions => {
      if (cancelled) return;
      setSaved(instructions);
      setDraft(instructions);
    }, (error: unknown) => {
      if (!cancelled) logRpcFailure("Failed to load agent instructions:", error);
    });
    return () => { cancelled = true; };
  }, [authenticatedApi, userId]);

  const tooLong = draft.length > MAX_AGENT_INSTRUCTIONS_LENGTH;
  const dirty = saved !== null && draft !== saved;

  const save = async () => {
    setSaving(true);
    try {
      await authenticatedApi.setAgentInstructions(draft);
      // The server keeps only-whitespace text as none.
      let stored = draft.trim() === "" ? "" : draft;
      setSaved(stored);
      setDraft(stored);
      toasts.add({
        title: stored ? "Agent instructions saved" : "Agent instructions cleared",
        variant: "success",
      });
    } catch (error) {
      logRpcFailure("Failed to save agent instructions:", error);
      toasts.add({ title: "Failed to save agent instructions", variant: "error" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="flex flex-col gap-3">
      <h2 className="px-1 text-[12px] font-medium uppercase tracking-[0.08em] text-kumo-inactive">
        Agent instructions
      </h2>
      <div className="flex flex-col gap-3 rounded-xl border border-kumo-line bg-kumo-base p-5">
        <InputArea
          label="Personal instructions"
          description={tooLong
            ? undefined
            : "The agent follows these in every chat you start, in any workspace. Tell it how you want it to work and communicate with you."}
          error={tooLong
            ? `Keep it under ${MAX_AGENT_INSTRUCTIONS_LENGTH.toLocaleString()} characters (now ${draft.length.toLocaleString()}).`
            : undefined}
          variant={tooLong ? "error" : "default"}
          value={draft}
          onValueChange={setDraft}
          placeholder={saved === null ? "Loading…" : PLACEHOLDER}
          disabled={saved === null}
          autoResize
          minRows={4}
          maxRows={16}
        />
        <div className="flex justify-end gap-2">
          {dirty && (
            <Button variant="ghost" onClick={() => setDraft(saved)} disabled={saving}>
              Revert
            </Button>
          )}
          <Button
            variant="primary"
            icon={<Check size={15} weight="bold" />}
            onClick={() => void save()}
            disabled={!dirty || tooLong}
            loading={saving}
          >
            Save
          </Button>
        </div>
      </div>
    </section>
  );
};
