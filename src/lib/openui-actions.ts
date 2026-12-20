/**
 * 可交互卡片动作 → 发回助手的一条用户消息（纯函数，不依赖 React / DOM，单测可直接跑）。
 *
 * runtime 给的 formState 形状：
 *  - 在 Form 里点按钮：`{ [formName]: { field: { value, componentType } } }`
 *  - 在 Form 外交互：整份 store 快照，`$var` 也包成 `{ value, componentType }` 或裸值
 * 这里摊平成给模型看的紧凑 JSON：`{ form?: {...}, vars?: {...}, context?: any }`。
 */

export type OpenUiActionLike = {
  humanFriendlyMessage?: string;
  formState?: Record<string, unknown>;
  formName?: string;
  params?: Record<string, unknown>;
};

/** 取回被 runtime 包成 { value, componentType } 的字段裸值。 */
function unwrapValue(value: unknown): unknown {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    if ("value" in record && "componentType" in record) return record.value;
  }
  return value;
}

/** 把 runtime 的原始 formState 摊平成 `{ form, vars, context }`；全空返回 null。 */
export function compactActionPayload(event: Pick<OpenUiActionLike, "formState" | "formName" | "params">): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  const forms: Record<string, Record<string, unknown>> = {};
  const vars: Record<string, unknown> = {};
  const state = event.formState ?? {};
  for (const [key, raw] of Object.entries(state)) {
    if (key.startsWith("$")) {
      vars[key.slice(1)] = unwrapValue(raw);
      continue;
    }
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      const fields: Record<string, unknown> = {};
      for (const [field, fieldValue] of Object.entries(raw as Record<string, unknown>)) {
        fields[field] = unwrapValue(fieldValue);
      }
      if (Object.keys(fields).length) forms[key] = fields;
      continue;
    }
    if (raw != null) vars[key] = unwrapValue(raw);
  }
  if (Object.keys(forms).length === 1) out.form = Object.values(forms)[0];
  else if (Object.keys(forms).length > 1) out.forms = forms;
  if (Object.keys(vars).length) out.vars = vars;
  if (event.params && event.params.context !== undefined) out.context = event.params.context;
  return Object.keys(out).length ? out : null;
}

const VALIDATION_ZH: Array<[RegExp, string]> = [
  [/^This field is required$/, "此项必填"],
  [/^At least one option is required$/, "至少选择一项"],
  [/^Please enter a valid email$/, "请输入有效的邮箱地址"],
  [/^Please enter a valid URL$/, "请输入有效的网址"],
  [/^Must be a number$/, "请输入数字"],
  [/^Must be at least (.+) characters$/, "至少 $1 个字符"],
  [/^Must be no more than (.+) characters$/, "最多 $1 个字符"],
  [/^Must be at least (.+)$/, "不能小于 $1"],
  [/^Must be no more than (.+)$/, "不能大于 $1"],
  [/^Invalid format$/, "格式不正确"],
];

/** 把 runtime 内置校验器的英文提示翻成中文（未命中原样返回）。 */
export function localizeFieldError(message: string | undefined): string | undefined {
  if (!message) return message;
  for (const [pattern, zh] of VALIDATION_ZH) {
    if (pattern.test(message)) return message.replace(pattern, zh);
  }
  return message;
}

/** 把卡片动作变成发回给助手的一条用户消息（没有附加数据时就是纯文案）。 */
export function actionToAssistantText(event: Pick<OpenUiActionLike, "humanFriendlyMessage" | "formState" | "formName" | "params">): string {
  const message = String(event.humanFriendlyMessage ?? "").trim();
  const payload = compactActionPayload(event);
  if (!payload) return message;
  const suffix = `[卡片数据] ${JSON.stringify(payload)}`;
  return message ? `${message}\n\n${suffix}` : suffix;
}
