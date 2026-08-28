"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import {
  Badge,
  Button,
  Card,
  Empty,
  ErrorBox,
  Field,
  inputClass,
  Spinner,
  Toggle,
} from "@/components/ui";
import { useApi } from "@/hooks/use-api";
import { apiFetch, ApiError } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import type {
  AiModelsResponse,
  AiProvidersResponse,
  AiUsageResponse,
  GuildRole,
  GuildSettings,
} from "@/lib/types";

/**
 * หน้าตั้งค่า AI
 *
 * ## เรียงตามลำดับที่ต้องตั้งจริง
 *
 * 1. เลือกผู้ให้บริการ + ใส่ key  ← ไม่มีอันนี้ อย่างอื่นทำอะไรไม่ได้เลย
 * 2. เลือก model                 ← ต้องมี key ก่อนจึงถามรายชื่อจากผู้ให้บริการได้
 * 3. เปิดใช้ + ห้อง + สิทธิ์
 * 4. เพดานและยอดใช้งาน
 *
 * เดิมเรียงสลับกันจนผู้ดูแลไปติ๊ก model ก่อนใส่ key แล้วงงว่าทำไมไม่มีตัวเลือก
 *
 * ## ทำไมต้องโชว์ปลายทางที่ยิงจริง
 *
 * base URL เคยอยู่ใน env ตัวเดียวโดยที่หน้าเว็บไม่แสดงอะไรเลย ผู้ดูแลจึงมองไม่เห็น
 * ว่า key ที่ใส่จะถูกส่งไปที่ไหน — เป็นต้นเหตุที่ key ของบริการอื่นถูกบันทึกเข้าไป
 * ได้และไม่มีใครรู้จนกว่าจะเจอ 401
 */

/** ขั้นที่ 1 — ผู้ให้บริการกับ key เป็นเรื่องเดียวกัน จึงอยู่การ์ดเดียวกัน */
function ProviderCard({
  guildId,
  usage,
  providers,
  onSaved,
}: {
  guildId: string;
  usage: AiUsageResponse;
  providers: AiProvidersResponse | null;
  onSaved: () => void;
}) {
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState<"save" | "remove" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const options = providers?.providers ?? [];
  const activeId = pickedId ?? usage.provider.id;
  const active = options.find((option) => option.id === activeId) ?? usage.provider;

  /** เปลี่ยนผู้ให้บริการแล้ว key เดิมใช้ไม่ได้ ต้องใส่ใหม่พร้อมกัน */
  const switching = activeId !== usage.provider.id;

  const run = (action: "save" | "remove", request: Promise<unknown>, message: string) => {
    setBusy(action);
    setError(null);
    setDone(null);

    request
      .then(() => {
        setApiKey("");
        setPickedId(null);
        setDone(message);
        onSaved();
      })
      .catch((caught: unknown) => {
        setError(caught instanceof ApiError ? caught.message : "Request failed");
      })
      .finally(() => setBusy(null));
  };

  return (
    <Card
      title="1 · Provider & API key"
      description="Each server uses its own key, so usage is billed to whoever owns the server"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Provider"
          hint={
            switching
              ? "Switching provider — save a matching key below"
              : `Requests go to ${active.baseUrl}`
          }
        >
          <select
            value={activeId}
            onChange={(event) => setPickedId(event.target.value)}
            className={inputClass}
          >
            {options.length === 0 && <option value={activeId}>{active.label}</option>}
            {options.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </Field>

        <Field
          label={usage.credentials.configured && !switching ? "Replace the key" : "API key"}
          hint="Stored encrypted. Never sent back to the browser or written to the audit log."
        >
          <input
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
            placeholder={active.keyHint}
            className={inputClass}
          />
        </Field>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3 text-sm">
        {usage.credentials.configured ? (
          <>
            <Badge tone="success">{usage.credentials.provider ?? "Key set"}</Badge>
            <span className="font-mono text-muted">••••••••{usage.credentials.last4}</span>
            {usage.credentials.setAt && (
              <span className="text-xs text-faint">
                set {formatDateTime(usage.credentials.setAt)}
              </span>
            )}
          </>
        ) : (
          <Badge tone="warning">No key yet — AI stays off until one is saved</Badge>
        )}

        {/* apiStyle บอกว่ายิง endpoint ไหน — Gemini ไม่มี /responses */}
        <Badge>{active.apiStyle === "chat" ? "chat/completions" : "responses"}</Badge>

        <a
          href={active.docsUrl}
          target="_blank"
          rel="noreferrer"
          className="text-xs text-muted underline hover:text-ink"
        >
          where to get a key ↗
        </a>
      </div>

      {providers?.baseUrlOverride && (
        <p className="mt-3 rounded-lg border border-warning/30 bg-warning/10 p-3 text-xs text-warning">
          OPENAI_BASE_URL is set in backend/.env, so every server is forced to{" "}
          <span className="font-mono">{providers.baseUrlOverride}</span> no matter which provider
          is picked here.
        </p>
      )}

      {error && (
        <div className="mt-4">
          <ErrorBox message={error} />
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button
          onClick={() =>
            run(
              "save",
              apiFetch(`/api/guilds/${guildId}/ai/credentials`, {
                method: "PUT",
                body: JSON.stringify({ apiKey: apiKey.trim(), provider: activeId }),
              }),
              "Key saved",
            )
          }
          disabled={busy !== null || apiKey.trim().length < 20}
          loading={busy === "save"}
        >
          Save provider &amp; key
        </Button>

        {usage.credentials.configured && (
          <Button
            variant="danger"
            onClick={() =>
              run(
                "remove",
                apiFetch(`/api/guilds/${guildId}/ai/credentials`, { method: "DELETE" }),
                "Key removed",
              )
            }
            disabled={busy !== null}
            loading={busy === "remove"}
          >
            Remove key
          </Button>
        )}

        {done && <span className="text-sm text-success">{done}</span>}
      </div>

      <p className="mt-3 text-xs text-faint">
        The key is verified against the provider before it is stored, so a wrong or mismatched key
        is rejected here instead of failing silently later.
      </p>
    </Card>
  );
}

/** ขั้นที่ 2 — รายชื่อ model มาจากผู้ให้บริการสด ๆ ไม่ใช่รายการที่เขียนไว้ในไฟล์ */
function ModelsCard({
  draft,
  models,
  onChange,
}: {
  draft: GuildSettings;
  models: AiModelsResponse | null;
  onChange: (next: GuildSettings) => void;
}) {
  const [filter, setFilter] = useState("");

  const offered = models?.models ?? [];
  const shown = offered.filter((model) => model.toLowerCase().includes(filter.toLowerCase()));

  /**
   * model ที่ติ๊กไว้แต่ผู้ให้บริการไม่เสนอแล้ว
   *
   * ต้องแสดง ไม่ใช่ซ่อน — Gemini ปิด `gemini-2.5-flash` สำหรับ key ใหม่ทั้งที่ยัง
   * list อยู่ ผู้ดูแลควรรู้ว่าตัวที่เคยเลือกไว้ใช้ไม่ได้แล้ว
   */
  const stale = draft.aiAllowedModels.filter((model) => !offered.includes(model));

  const toggle = (model: string, checked: boolean) => {
    const next = checked
      ? [...draft.aiAllowedModels, model]
      : draft.aiAllowedModels.filter((entry) => entry !== model);

    onChange({
      ...draft,
      aiAllowedModels: next,
      // ถอด default ออกเมื่อไม่อยู่ในรายการที่อนุญาตแล้ว ไม่งั้น backend ปฏิเสธ
      aiDefaultModel:
        draft.aiDefaultModel && next.includes(draft.aiDefaultModel)
          ? draft.aiDefaultModel
          : null,
    });
  };

  return (
    <Card
      title="2 · Models"
      description="Fetched live from the provider — tick what this server may use"
      actions={
        offered.length > 8 ? (
          <div className="w-40">
            <input
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder="filter…"
              className={inputClass}
            />
          </div>
        ) : undefined
      }
    >
      {models === null && <Spinner label="Asking the provider" />}

      {models?.reason && <ErrorBox message={models.reason} />}

      {models && !models.reason && offered.length === 0 && (
        <Empty>The provider returned no usable text model</Empty>
      )}

      {shown.length > 0 && (
        <div className="max-h-64 space-y-1 overflow-y-auto rounded-lg border border-line p-2">
          {shown.map((model) => (
            <Toggle
              key={model}
              size="sm"
              checked={draft.aiAllowedModels.includes(model)}
              onChange={(checked) => toggle(model, checked)}
              label={<span className="font-mono text-xs">{model}</span>}
            />
          ))}
        </div>
      )}

      {models && offered.length > 0 && (
        <p className="mt-2 text-xs text-faint">
          {offered.length} text models · {models.totalOffered - offered.length} filtered out
          (image, audio, embedding)
          {filter && ` · showing ${shown.length}`}
        </p>
      )}

      {stale.length > 0 && (
        <p className="mt-3 text-xs text-warning">
          Ticked but no longer offered by the provider: {stale.join(", ")}
        </p>
      )}

      <div className="mt-5">
        <Field
          label="Default model"
          hint="Used when nobody picks one in /ai — must be ticked above"
        >
          <select
            value={draft.aiDefaultModel ?? ""}
            onChange={(event) =>
              onChange({ ...draft, aiDefaultModel: event.target.value || null })
            }
            className={inputClass}
          >
            <option value="">— First ticked model —</option>
            {draft.aiAllowedModels
              .filter((model) => offered.includes(model))
              .map((model) => (
                <option key={model} value={model}>
                  {model}
                </option>
              ))}
          </select>
        </Field>
      </div>
    </Card>
  );
}

export default function AiPage() {
  const { guildId } = useParams<{ guildId: string }>();
  const settings = useApi<GuildSettings>(`/api/guilds/${guildId}/settings`);
  const roles = useApi<{ roles: GuildRole[] }>(`/api/guilds/${guildId}/roles`);
  const ai = useApi<AiUsageResponse>(`/api/guilds/${guildId}/ai/usage`);
  const providers = useApi<AiProvidersResponse>("/api/ai/providers");
  const models = useApi<AiModelsResponse>(`/api/guilds/${guildId}/ai/models`);

  const [edits, setEdits] = useState<GuildSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /**
   * ยึดค่าจาก server จนกว่าผู้ใช้จะแก้ แทนการ copy ลง state ผ่าน effect
   *
   * พอ save เสร็จเราล้าง `edits` ทิ้งเพื่อกลับไปแสดงค่าที่ server ตอบกลับมา
   * ซึ่งเป็นค่าที่ผ่าน validation จริงแล้ว ไม่ใช่ค่าที่ผู้ใช้พิมพ์
   */
  const draft = edits ?? settings.data;

  // เช็ค error ก่อน — ไม่งั้นตอน API ล้ม draft จะเป็น null แล้วค้างที่ spinner ตลอด
  if (settings.error) return <ErrorBox message={settings.error.message} />;
  if (!draft) return <Spinner />;


  const save = () => {
    setSaving(true);
    setError(null);
    setSaved(false);

    /**
     * **ไม่มี API key ในนี้โดยเจตนา** — key ไปทาง `PUT /ai/credentials` เท่านั้น
     * เพราะ handler ของ settings เขียน audit จากทุก field ที่ส่งมา (AC-AI-06)
     */
    apiFetch(`/api/guilds/${guildId}/settings`, {
      method: "PATCH",
      body: JSON.stringify({
        aiEnabled: draft.aiEnabled,
        aiWebFallback: draft.aiWebFallback,
        aiStorePrompts: draft.aiStorePrompts,
        aiAllowedRoleIds: draft.aiAllowedRoleIds,
        aiAllowedModels: draft.aiAllowedModels,
        aiDefaultModel: draft.aiDefaultModel,
        aiMonthlyRequestLimit: draft.aiMonthlyRequestLimit,
        aiLogRetentionDays: draft.aiLogRetentionDays,
      }),
    })
      .then(() => {
        setSaved(true);
        setEdits(null);
        settings.reload();
        ai.reload();
      })
      .catch((caught: unknown) => {
        setError(caught instanceof ApiError ? caught.message : "Failed to save");
      })
      .finally(() => setSaving(false));
  };

  const refreshAfterKey = () => {
    settings.reload();
    ai.reload();
    // key เปลี่ยนแล้วรายชื่อ model ก็เปลี่ยนตามผู้ให้บริการใหม่
    models.reload();
  };

  return (
    <div className="space-y-6">
      {/* blockers อยู่บนสุด เพราะเป็นสิ่งเดียวที่ตอบว่า "ทำไมยังใช้ไม่ได้" */}
      {ai.data && !ai.data.availability.available && (
        <div className="rounded-lg border border-warning/30 bg-warning/10 p-4 text-sm text-warning">
          <p className="font-medium">
            AI is not available yet
            {ai.data.availability.systemLevel &&
              " — blocked at the system level; fix it in backend/.env"}
          </p>
          <ul className="mt-2 list-inside list-disc space-y-0.5 text-xs">
            {ai.data.availability.blockers.map((blocker) => (
              <li key={blocker}>{blocker}</li>
            ))}
          </ul>
        </div>
      )}

      {ai.data && (
        <ProviderCard
          guildId={guildId}
          usage={ai.data}
          providers={providers.data}
          onSaved={refreshAfterKey}
        />
      )}

      <ModelsCard
        draft={draft}
        models={models.loading ? null : models.data}
        onChange={setEdits}
      />

      <Card title="3 · Access" description="Who may ask, and where">
        <div className="space-y-5">
          <Toggle
            checked={draft.aiEnabled}
            onChange={(checked) => setEdits({ ...draft, aiEnabled: checked })}
            label="Enable AI for this server"
          />

          <Toggle
              checked={draft.aiWebFallback}
              onChange={(checked) => setEdits({ ...draft, aiWebFallback: checked })}
              label="Search the web when this server&apos;s own data cannot answer"
              hint="Sends the question to the search provider. Off by default."
          />

          <Toggle
            checked={draft.aiStorePrompts}
            onChange={(checked) => setEdits({ ...draft, aiStorePrompts: checked })}
            label="Keep the prompt and answer text in Prompt History"
            hint="Off by default (DEC-AI-04). Deleted with the AI log retention above."
          />

          <Field
            label="Roles allowed to use AI"
            hint="None ticked = Manage Server and above only (up to 20)"
          >
            <div className="mt-1 max-h-40 space-y-1 overflow-y-auto rounded-lg border border-line p-2">
              {roles.data?.roles.length === 0 && (
                <p className="text-xs text-muted">No roles in this server</p>
              )}
              {roles.data?.roles.map((role) => (
                <Toggle
                  key={role.id}
                  size="sm"
                  checked={draft.aiAllowedRoleIds.includes(role.id)}
                  onChange={(checked) =>
                    setEdits({
                      ...draft,
                      aiAllowedRoleIds: checked
                        ? [...draft.aiAllowedRoleIds, role.id]
                        : draft.aiAllowedRoleIds.filter((id) => id !== role.id),
                    })
                  }
                  label={role.name}
                />
              ))}
            </div>
          </Field>
        </div>
      </Card>

      <Card
        title="4 · Limits & usage"
        description="Counted per server against the system budget"
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Monthly request limit"
            hint="Empty = use the system limit / 0 = disabled"
          >
            <input
              type="number"
              min={0}
              value={draft.aiMonthlyRequestLimit ?? ""}
              onChange={(event) =>
                setEdits({
                  ...draft,
                  aiMonthlyRequestLimit:
                    event.target.value === "" ? null : Number(event.target.value),
                })
              }
              className={inputClass}
            />
          </Field>

          <Field label="AI log retention (days)" hint="Separate from the voice event retention">
            <input
              type="number"
              min={1}
              max={365}
              value={draft.aiLogRetentionDays}
              onChange={(event) =>
                setEdits({ ...draft, aiLogRetentionDays: Number(event.target.value) })
              }
              className={inputClass}
            />
          </Field>
        </div>

        {ai.data && (
          <div className="mt-5 border-t border-line pt-4">
            <div className="grid gap-2 text-sm sm:grid-cols-2">
              <p>
                Today: {ai.data.usage.today.requests} requests ·{" "}
                {ai.data.usage.today.costUsd.toFixed(4)} /{" "}
                {ai.data.usage.limits.dailyBudgetUsd} USD
              </p>
              <p>
                This month: {ai.data.usage.month.requests} requests ·{" "}
                {ai.data.usage.month.costUsd.toFixed(4)} /{" "}
                {ai.data.usage.limits.monthlyBudgetUsd} USD
              </p>
            </div>

            <div className="mt-3 grid gap-2 text-xs text-muted sm:grid-cols-2">
              <p>Per-user hourly cap: {ai.data.usage.limits.perUserHourly}</p>
              <p>Per-server daily cap: {ai.data.usage.limits.perGuildDaily}</p>
              <p>
                Tokens this month: {ai.data.usage.month.inputTokens} in /{" "}
                {ai.data.usage.month.outputTokens} out
              </p>
            </div>

            {ai.data.usage.reasons.length > 0 && (
              <p className="mt-3 text-xs text-danger">{ai.data.usage.reasons.join(" · ")}</p>
            )}
          </div>
        )}
      </Card>

      {error && <ErrorBox message={error} />}

      <div className="flex items-center gap-3">
        <Button onClick={save} loading={saving}>
          Save settings
        </Button>
        {saved && <span className="text-sm text-success">Saved</span>}
        <span className="text-xs text-faint">
          The provider and key have their own save button above.
        </span>
      </div>
    </div>
  );
}
