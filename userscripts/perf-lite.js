// @name Performance Lite (No-GPU)
// @name:zh-CN 极简性能模式（无 GPU 优化）
// @name:zh-TW 極簡效能模式（無 GPU 最佳化）
// @description Disable backdrop blur, shadows, smooth scrolling, and animations for smoother CPU rendering
// @description:zh-CN 关闭毛玻璃模糊、投影阴影、平滑滚动与过渡动画，提升无 GPU 或低算力设备的流畅度
// @description:zh-TW 關閉毛玻璃模糊、投影陰影、平滑捲動與過渡動畫，提升無 GPU 或低算力裝置的流暢度
// @target main

(() => {
  const STYLE_ID = 'gemini-linux-perf-lite-style';
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    html, body, * {
      scroll-behavior: auto !important;
    }
    *, *::before, *::after {
      backdrop-filter: none !important;
      -webkit-backdrop-filter: none !important;
      box-shadow: none !important;
      text-shadow: none !important;
      animation: none !important;
      transition: none !important;
    }
  `;
  (document.head || document.documentElement).appendChild(style);
})();
