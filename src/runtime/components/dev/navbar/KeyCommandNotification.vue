<script setup>
// Vue composables
// Vue composables (defineProps auto-imported by Vue compiler)

/**
 * Props for the key command notification
 * @property {string} command - The command key (e.g., 'Ctrl + R')
 * @property {string} action - The action description
 * @property {boolean} show - Whether to show the notification
 * @property {string} type - Notification type ('default' or 'error')
 */
const _props = defineProps({
  command: {
    type: String,
    required: true,
  },
  action: {
    type: String,
    required: true,
  },
  show: {
    type: Boolean,
    required: true,
  },
  type: {
    type: String,
    default: 'default',
    validator: value => ['default', 'error'].includes(value),
  },
})
</script>

<template>
  <!-- Slide-up transition for notification -->
  <Transition name="sd-slide-up">
    <div
      v-if="show"
      class="sd-notification"
      :class="{ 'sd-error-notification': type === 'error' }"
    >
      <div
        class="sd-notification-content"
        :class="{ 'sd-error-content': type === 'error' }"
      >
        <div class="sd-command-badge">
          <kbd
            class="sd-command-key"
            :class="{ 'sd-error-key': type === 'error' }"
          >{{ command }}</kbd>
        </div>
        <div
          class="sd-action-text"
          :class="{ 'sd-error-text': type === 'error' }"
        >
          {{ action }}
        </div>
      </div>
      <div
        class="sd-notification-arrow"
        :class="{ 'sd-error-arrow': type === 'error' }"
      />
    </div>
  </Transition>
</template>

<style scoped>
.sd-notification {
  position: fixed;
  top: 50px;
  left: 60px;
  background: var(--sd-bg);
  border: 1px solid var(--sd-line);
  border-radius: 8px;
  box-shadow:
    0 4px 6px -1px rgba(0, 0, 0, 0.1),
    0 2px 4px -1px rgba(0, 0, 0, 0.06),
    0 0 0 1px rgba(0, 0, 0, 0.05);
  z-index: 9999;
  max-width: 300px;
  overflow: hidden;
}

.sd-error-notification {
  background: var(--sd-error-bg);
  border: 1px solid var(--sd-error-line);
}

.sd-notification-content {
  padding: 12px 16px;
  background: linear-gradient(135deg, var(--sd-bg) 0%, var(--sd-chrome) 100%);
}

.sd-error-content {
  background: linear-gradient(135deg, var(--sd-error-bg) 0%, var(--sd-error-bg) 100%);
}

.sd-command-badge {
  display: flex;
  align-items: center;
  margin-bottom: 8px;
}

.sd-command-key {
  background: var(--primary);
  color: var(--primary-foreground);
  padding: 4px 8px;
  border-radius: 4px;
  font-family: 'SF Mono', Monaco, 'Cascadia Code', 'Roboto Mono', Consolas, 'Courier New', monospace;
  font-size: 0.875rem;
  font-weight: 600;
  letter-spacing: 0.025em;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.1);
  border: 1px solid var(--primary);
}

.sd-error-key {
  background: var(--sd-error);
  color: var(--sd-error-bg);
  border: 1px solid var(--sd-error);
}

.sd-action-text {
  color: var(--foreground);
  font-size: 0.875rem;
  font-weight: 500;
  line-height: 1.4;
}

.sd-error-text {
  color: var(--sd-error);
}

.sd-notification-arrow {
  position: absolute;
  top: -6px;
  left: 20px;
  transform: rotate(45deg);
  width: 12px;
  height: 12px;
  background: var(--sd-bg);
  border-left: 1px solid var(--sd-line);
  border-top: 1px solid var(--sd-line);
}

.sd-error-arrow {
  background: var(--sd-error-bg);
  border-left: 1px solid var(--sd-error-line);
  border-top: 1px solid var(--sd-error-line);
}

/* Animation */
.sd-slide-up-enter-active,
.sd-slide-up-leave-active {
  transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
}

.sd-slide-up-enter-from {
  opacity: 0;
  transform: translateX(-100%) translateY(-10px);
}

.sd-slide-up-leave-to {
  opacity: 0;
  transform: translateX(-100%) translateY(-10px);
}

/* Stronger shadow when the dev tools are dark */
[data-sd-mode='dark'] .sd-notification {
  box-shadow:
    0 4px 6px -1px rgba(0, 0, 0, 0.3),
    0 2px 4px -1px rgba(0, 0, 0, 0.2),
    0 0 0 1px rgba(255, 255, 255, 0.1);
}
</style>
