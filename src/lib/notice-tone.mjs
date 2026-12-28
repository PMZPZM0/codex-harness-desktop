/**
 * 通知语气推断（纯函数，放 lib 供共享组件直接引用）。
 * 除按文案推断外，调用方也可显式传 tone（同一件事在不同场景配色不同：普通新建=蓝 info、中枢=琥珀 warning）。
 */
export function noticeTone(text) {
  if (/失败|错误|无效|无法|不存在|请先|剪贴板中没有|不能为空/i.test(text)) return "error";
  if (/已复制|已保存|已安装|已卸载|已切换|已生效|成功|已发送|已提供|已开启|已关闭|已更新|已重命名|已创建|已启动/i.test(text)) return "success";
  if (/警告|注意|即将|可能|建议|重试|部分/.test(text)) return "warning";
  return "info";
}
