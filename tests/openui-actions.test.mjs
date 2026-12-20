import test from "node:test";
import assert from "node:assert/strict";
import { actionToAssistantText, compactActionPayload, localizeFieldError } from "../src/lib/openui-actions.ts";

/** 可交互卡片动作 → 发回助手的消息：表单值/本地变量摊平，空状态不产生噪声。 */
test("Form 内按钮：{ formName: { field: { value, componentType } } } 摊平成 { form: { field: value } }", () => {
  const text = actionToAssistantText({
    humanFriendlyMessage: "提交给助手",
    formName: "newTask",
    formState: {
      newTask: {
        title: { value: "整理下载目录", componentType: "Input" },
        level: { value: "high", componentType: "Select" },
      },
    },
    params: {},
  });
  assert.equal(text, "提交给助手\n\n[卡片数据] {\"form\":{\"title\":\"整理下载目录\",\"level\":\"high\"}}");
});

test("无表单时：$变量与 @ToAssistant 第二参数 context 一起带上", () => {
  const payload = compactActionPayload({
    formState: {
      $qty: { value: 3, componentType: "Input" },
      $env: "prod",
    },
    params: { context: { orderId: 42 } },
  });
  assert.deepEqual(payload, { vars: { qty: 3, env: "prod" }, context: { orderId: 42 } });
  assert.equal(
    actionToAssistantText({ humanFriendlyMessage: "按这个下单", formState: { $qty: 3 }, params: { context: { orderId: 42 } } }),
    "按这个下单\n\n[卡片数据] {\"vars\":{\"qty\":3},\"context\":{\"orderId\":42}}",
  );
});

test("什么附加数据都没有：只发文案，不带空的 [卡片数据]", () => {
  assert.equal(compactActionPayload({ formState: {}, params: {} }), null);
  assert.equal(actionToAssistantText({ humanFriendlyMessage: " 继续 ", formState: {}, params: {} }), "继续");
  // 空文案 + 有数据：只留数据行（仍能被模型理解）
  assert.equal(
    actionToAssistantText({ humanFriendlyMessage: "", formState: { $n: 2 }, params: {} }),
    "[卡片数据] {\"vars\":{\"n\":2}}",
  );
});

test("多个表单：收成 forms 映射，不丢任何一组", () => {
  const payload = compactActionPayload({
    formState: {
      a: { x: { value: 1, componentType: "Input" } },
      b: { y: { value: "2", componentType: "Input" } },
    },
    params: {},
  });
  assert.deepEqual(payload, { forms: { a: { x: 1 }, b: { y: "2" } } });
});

test("校验提示本地化：内置英文提示翻成中文，未命中原样返回", () => {
  assert.equal(localizeFieldError("This field is required"), "此项必填");
  assert.equal(localizeFieldError("Please enter a valid email"), "请输入有效的邮箱地址");
  assert.equal(localizeFieldError("Must be at least 2 characters"), "至少 2 个字符");
  assert.equal(localizeFieldError("Must be no more than 10"), "不能大于 10");
  assert.equal(localizeFieldError("Must be at least 5"), "不能小于 5");
  assert.equal(localizeFieldError("Invalid format"), "格式不正确");
  assert.equal(localizeFieldError("xxx 别的错误"), "xxx 别的错误");
  assert.equal(localizeFieldError(undefined), undefined);
});
