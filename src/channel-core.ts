// channel-outbound since OpenClaw 2026.12 (channel-reply-pipeline was removed); 2026.9.6 exports it there too.
import { createReplyPrefixOptions } from "openclaw/plugin-sdk/channel-outbound";

// The ham-radio prompt rides in GroupSystemPrompt (OpenClaw's per-turn extra
// system prompt) rather than in BodyForAgent: the body is persisted to the
// session transcript, so a prompt there is re-sent once per past turn —
// ~11 KB each — slowing every model call as the radio session grows.
export function createRadioContextPayload(
  runtime: any,
  cfg: any,
  route: any,
  text: string,
  systemPrompt: string,
  signalReport: string,
) {
  const envelopeOptions = runtime.channel.reply.resolveEnvelopeFormatOptions(cfg);
  const body = runtime.channel.reply.formatAgentEnvelope({
    channel: "DigiRig",
    from: "radio",
    timestamp: Date.now(),
    envelope: envelopeOptions,
    body: text,
  });

  const radioSessionKey = radioSessionKeyFor(route.agentId);
  return runtime.channel.reply.finalizeInboundContext({
    Body: body,
    RawBody: text,
    CommandBody: text,
    BodyForAgent: `${text}${signalReport}`,
    GroupSystemPrompt: systemPrompt,
    BodyForCommands: text,
    CommandSource: "channel",
    CommandTargetSessionKey: radioSessionKey,
    From: "digirig:radio",
    To: "digirig:radio",
    SessionKey: radioSessionKey,
    AccountId: route.accountId,
    ChatType: "direct",
    ConversationLabel: "radio",
    SenderName: "radio",
    SenderId: "radio",
    Provider: "digirig",
    Surface: "digirig",
    MessageSid: `digirig-${Date.now()}`,
    OriginatingChannel: "digirig",
    OriginatingTo: "digirig:radio",
    CommandAuthorized: true,
  });
}

// OpenClaw 2026.9+ rejects session writes to non-canonical keys; the canonical
// form is agent-scoped, which also matches where pre-upgrade radio history lives.
export function radioSessionKeyFor(agentId: string | undefined): string {
  return `agent:${agentId || "main"}:digirig:radio`;
}

export async function recordInboundSession(runtime: any, cfg: any, route: any, ctxPayload: any, log: any) {
  const storePath = runtime.channel.session.resolveStorePath(cfg.session?.store, {
    agentId: route.agentId,
  });
  await runtime.channel.session.recordInboundSession({
    storePath,
    sessionKey: ctxPayload.SessionKey ?? route.sessionKey,
    ctx: ctxPayload,
    onRecordError: (err: unknown) => log?.error?.(`[digirig] session record error: ${String(err)}`),
  });
}

export async function dispatchRadioReply(params: {
  runtime: any;
  cfg: any;
  route: any;
  ctxPayload: any;
  deliver: (payload: { text?: string }) => Promise<void>;
  log: any;
  /** One-shot thinking level for this run (e.g. "low"); not persisted to the session. */
  thinkingLevel?: string;
  /** The model OpenClaw actually runs this turn on (after any fallback). */
  onModelSelected?: (selected: { provider?: string; model?: string; thinkLevel?: string }) => void;
  onToolStart?: (toolName: string | undefined) => void;
  onDeliveryError?: (err: unknown) => void;
  onAgentRunStarted?: () => void;
  /** Called on every streamed text delta from the model (timing only). */
  onPartialText?: () => void;
}) {
  const { runtime, cfg, route, ctxPayload, deliver, log, thinkingLevel, onToolStart, onDeliveryError, onAgentRunStarted, onPartialText } = params;
  const onRadioModelSelected = params.onModelSelected;

  // Clone config to apply LLM override for radio
  const radioCfg = JSON.parse(JSON.stringify(cfg));
  const digirigCfg = radioCfg.channels?.digirig ?? {};
  const modelOverride = digirigCfg.llm?.model;
  const offlineFallback = digirigCfg.llm?.offlineFallbackModel;

  if (modelOverride && radioCfg.agents?.list) {
    const agent = radioCfg.agents.list.find((a: any) => a.id === route.agentId);
    if (agent) {
      if (!agent.model) agent.model = {};
      agent.model.primary = modelOverride;
      if (offlineFallback) {
        agent.model.fallbacks = [offlineFallback, ...(agent.model.fallbacks || [])];
      }
      log?.info?.(`[digirig] Overriding route agent model to: ${modelOverride} (fallback: ${offlineFallback || "none"})`);
    }
  }

  let prefixOptions: any = {};
  let onModelSelected: any = undefined;
  if (typeof createReplyPrefixOptions === "function") {
    const opts = createReplyPrefixOptions({
      cfg: radioCfg,
      agentId: route.agentId,
      channel: "digirig",
      accountId: route.accountId,
    });
    onModelSelected = opts.onModelSelected;
    const { onModelSelected: _, ...rest } = opts;
    prefixOptions = rest;
  }

  return runtime.channel.reply.dispatchReplyWithBufferedBlockDispatcher({
    ctx: ctxPayload,
    cfg: radioCfg,
    dispatcherOptions: {
      ...prefixOptions,
      deliver,
      onError: (err: unknown, info: { kind: string }) => {
        log?.error?.(`[digirig] ${info.kind} reply failed: ${String(err)}`);
        onDeliveryError?.(err);
      },
    },
    replyOptions: {
      ...(thinkingLevel ? { thinkingLevelOverride: thinkingLevel } : {}),
      onModelSelected: (selected: any) => {
        log?.info?.(`[digirig] Model selected for reply: ${selected.provider}/${selected.model}`);
        if (onModelSelected) onModelSelected(selected);
        onRadioModelSelected?.(selected);
      },
      onAgentRunStart: (runId: string) => {
        log?.info?.(`[digirig] agent run start: ${runId}`);
        onAgentRunStarted?.();
      },
      // Observer-only callbacks return false ("nothing shown to the user"):
      // any other result marks progress as visibly delivered, which OpenClaw
      // uses to let a later run failure stay silent.
      onToolStart: (payload: { name?: string }) => {
        log?.info?.(`[digirig] tool start: ${payload?.name ?? "?"}`);
        onToolStart?.(payload?.name);
        return false;
      },
      onPartialReply: () => {
        onPartialText?.();
        return false;
      },
      disableBlockStreaming: false,
    },
  });
}
