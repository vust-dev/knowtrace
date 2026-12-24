<script setup lang="ts">
import { onUnmounted, ref } from 'vue'

const group = '7633392'
const status = ref('')
let timer: ReturnType<typeof setTimeout>

/** 仅在用户点击后写入剪贴板，受限环境仍可选择群号手动复制。 */
async function copyGroup() {
  clearTimeout(timer)
  try {
    await navigator.clipboard.writeText(group)
    status.value = '已复制'
  } catch {
    status.value = '请手动复制'
  }
  timer = setTimeout(() => {
    status.value = ''
  }, 3000)
}

onUnmounted(() => clearTimeout(timer))
</script>

<template>
  <section class="community" data-ui="community-card" aria-label="知迹社区">
    <div>
      <h2>加入知迹社区</h2>
      <p>欢迎交流使用心得、分享部署经验，或聊聊你希望知迹增加的功能。</p>
      <p>
        发现问题？前往
        <a href="https://github.com/vust-dev/knowtrace/issues">GitHub Issues</a>
        反馈。
      </p>
    </div>
    <div class="group">
      <div>
        <span>官方 QQ 交流群</span>
        <strong>{{ group }}</strong>
      </div>
      <button type="button" data-ui="copy-qq-group" @click="copyGroup">
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          width="16"
          height="16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
        >
          <rect x="8" y="8" width="13" height="13" rx="2" />
          <path d="M16 5V4a1 1 0 0 0-1-1H5a2 2 0 0 0-2 2v10a1 1 0 0 0 1 1h1" />
        </svg>
        <span aria-live="polite">{{ status || '复制群号' }}</span>
      </button>
    </div>
  </section>
</template>

<style scoped>
.community {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 20px;
  margin-top: 24px;
  padding: clamp(20px, 3vw, 36px);
  background: linear-gradient(
    105deg,
    var(--vp-c-brand-soft),
    var(--vp-c-bg-soft)
  );
  border: 1px solid var(--vp-c-divider);
  border-radius: 14px;
}
.community h2 {
  margin: 0 0 8px;
  padding: 0;
  border: 0;
  font-size: 21px;
  line-height: 1.5;
  font-weight: 650;
}
.community p,
.group {
  margin: 0;
  color: var(--vp-c-text-2);
  font-size: 14px;
  line-height: 1.8;
}
.community a {
  color: var(--vp-c-brand-1);
  font-weight: 600;
}
.community a:hover {
  text-decoration: underline;
}
.group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px 24px;
}
.group strong {
  display: block;
  font-size: 25px;
  line-height: 1.3;
  letter-spacing: 0.05em;
  color: var(--vp-c-text-1);
  user-select: all;
}
.group button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 120px;
  padding: 8px 14px;
  border-radius: 24px;
  background: var(--vp-button-brand-bg);
  color: var(--vp-button-brand-text);
  font-weight: 600;
}
.group button:hover {
  background: var(--vp-button-brand-hover-bg);
}
</style>
