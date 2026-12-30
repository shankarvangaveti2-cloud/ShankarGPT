import { NextResponse } from "next/server";
import { isZeroCostModeEnabled } from "@/lib/ai/config";
import { AVAILABLE_MODELS, CATEGORY_DISPLAY_LABELS } from "@/lib/ai/models";
import { getProviderReadinessSummary } from "@/lib/ai/provider-registry";

export const runtime = "nodejs";

// Reports server-side zero-cost readiness and supported ShankarGPT modes.
// Never exposes API keys, secret metadata, or paid models.
export async function GET() {
  const zeroCostMode = isZeroCostModeEnabled();
  const readiness = getProviderReadinessSummary();
  const freeProvidersReady =
    readiness.gemini.ready ||
    readiness.groq.ready ||
    readiness.openrouter.ready;
  const configured = zeroCostMode && freeProvidersReady;

  return NextResponse.json({
    ok: true,
    zeroCostMode,
    configured,
    providers: {
      gemini: readiness.gemini.ready,
      groq: readiness.groq.ready,
      openrouter: readiness.openrouter.ready,
      nvidiaBackup: readiness.nvidia.ready && !zeroCostMode,
    },
    modes: ["auto", ...Object.keys(AVAILABLE_MODELS)],
    models: Object.entries(AVAILABLE_MODELS).map(([category, model]) => ({
      category,
      name:
        CATEGORY_DISPLAY_LABELS[
          category as keyof typeof CATEGORY_DISPLAY_LABELS
        ] ?? model.name,
      id: model.id,
    })),
  });
}
