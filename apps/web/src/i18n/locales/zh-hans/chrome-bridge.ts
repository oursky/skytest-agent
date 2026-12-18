import type { Messages } from '../../types';

export const ZH_HANS_CHROME_BRIDGE_MESSAGES = {
  "chromeBridge.check.title": "Chrome Bridge 连接检查",
  "chromeBridge.check.intro": "请在安装了 Chrome 扩展程序的机器上运行。它会通过你的浏览器，检查与扩展程序相同的路径。",
  "chromeBridge.check.step1": "打开 Chrome 扩展程序的侧边栏，切换到 Bridge Mode。",
  "chromeBridge.check.step2": "如果 Bridge Mode 已在运行，请按 Stop。Bridge Server URL 字段在运行期间无法编辑。",
  "chromeBridge.check.step3": "展开「Use remote server (optional)」并粘贴 Bridge Server URL。请保留 ?token= 部分。",
  "chromeBridge.check.step4": "按 Start，然后在下方粘贴同一个令牌并运行检查。",
  "chromeBridge.check.interstitial": "ngrok 第一次让浏览器进入 tunnel 时会显示警告页，请按「Visit Site」继续。",
  "chromeBridge.check.tokenLabel": "配对令牌",
  "chromeBridge.check.tokenPlaceholder": "Bridge Server URL 中的令牌",
  "chromeBridge.check.run": "运行检查",
  "chromeBridge.check.running": "检查中...",
  "chromeBridge.check.passed": "端点有响应，令牌也已通过验证。",
  "chromeBridge.check.failed": "检查未通过。",
  "chromeBridge.check.failedHint": "无令牌请求应返回 HTTP 401，带令牌请求应返回 200 或 502。带令牌仍返回 401，表示令牌与控制平面不符。网络错误表示这台机器无法连接到端点。",
} satisfies Messages;
