import type { Messages } from '../../types';

export const ZH_HANT_CHROME_BRIDGE_MESSAGES = {
  "chromeBridge.check.title": "Chrome Bridge 連線檢查",
  "chromeBridge.check.intro": "請在安裝了 Chrome 擴充功能的機器上執行。它會透過你的瀏覽器，檢查與擴充功能相同的路徑。",
  "chromeBridge.check.step1": "開啟 Chrome 擴充功能的側邊面板，切換至 Bridge Mode。",
  "chromeBridge.check.step2": "若 Bridge Mode 已在執行，請按 Stop。Bridge Server URL 欄位在執行期間無法編輯。",
  "chromeBridge.check.step3": "展開「Use remote server (optional)」並貼上 Bridge Server URL。請保留 ?token= 部分。",
  "chromeBridge.check.step4": "按 Start，然後在下方貼上同一個權杖並執行檢查。",
  "chromeBridge.check.interstitial": "ngrok 第一次讓瀏覽器進入 tunnel 時會顯示警告頁，請按「Visit Site」繼續。",
  "chromeBridge.check.tokenLabel": "配對權杖",
  "chromeBridge.check.tokenPlaceholder": "Bridge Server URL 內的權杖",
  "chromeBridge.check.run": "執行檢查",
  "chromeBridge.check.running": "檢查中...",
  "chromeBridge.check.passed": "端點有回應，權杖亦已通過驗證。",
  "chromeBridge.check.failed": "檢查未通過。",
  "chromeBridge.check.failedHint": "無權杖請求應回傳 HTTP 401，帶權杖請求應回傳 200 或 502。帶權杖仍回傳 401，代表權杖與 control plane 不符。網絡錯誤代表這台機器無法連到端點。",
} satisfies Messages;
