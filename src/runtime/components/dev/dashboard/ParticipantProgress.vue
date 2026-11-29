<script setup>
import { computed } from 'vue'
import { Check, Eye, FileCheck, LogOut, Play } from 'lucide-vue-next'

/**
 * Shared 3-stage participant lifecycle progress indicator rendered as
 * interlocking chevron segments (`>>>`):
 *   Consent > Visible > In progress | Done | Withdrawn
 *
 * Uses compact `C > V > P/D` chevrons (with `Withdrawn` spelled out in
 * red/pink) in the participant list (`size="compact"`) and labeled chevrons
 * in the participant header (`size="full"`).
 */
const props = defineProps({
  consented: {
    type: Boolean,
    default: false,
  },
  verified: {
    type: Boolean,
    default: false,
  },
  done: {
    type: Boolean,
    default: false,
  },
  withdrawn: {
    type: Boolean,
    default: false,
  },
  size: {
    type: String,
    default: 'compact',
  },
})

const steps = computed(() => {
  const consented = Boolean(props.consented)
  const verified = Boolean(props.verified)
  const done = Boolean(props.done)
  const withdrawn = Boolean(props.withdrawn)
  const inProgress = consented && !done && !withdrawn

  const consentState = consented ? 'ok' : 'pending'

  let finalStep
  if (withdrawn) {
    finalStep = { key: 'status', short: 'Withdrawn', label: 'Withdrawn', state: 'err', icon: LogOut }
  }
  else if (done) {
    finalStep = { key: 'status', short: 'Done', label: 'Done', state: 'ok', icon: Check }
  }
  else if (inProgress) {
    finalStep = { key: 'status', short: 'In progress', label: 'In progress', state: 'active', icon: Play }
  }
  else {
    finalStep = { key: 'status', short: 'No consent', label: 'No consent', state: 'pending', icon: Play }
  }

  const list = [
    { key: 'consented', short: 'C', label: 'Consent', state: consentState, icon: FileCheck },
  ]
  if (verified) {
    list.push({ key: 'visible', short: 'V', label: 'Visible', state: 'ok', icon: Eye })
  }
  list.push(finalStep)
  return list
})

const summaryTooltip = computed(() =>
  steps.value
    .map((s) => {
      const mark = s.state === 'ok' ? '✓' : s.state === 'active' ? '●' : s.state === 'err' ? '✕' : '○'
      return `${s.label} ${mark}`
    })
    .join(' → '),
)
</script>

<template>
  <span
    class="sd-prog"
    :class="`is-${size}`"
    :title="summaryTooltip"
    role="img"
    :aria-label="summaryTooltip"
  >
    <span
      v-for="(step, idx) in steps"
      :key="step.key"
      class="sd-prog-seg"
      :class="[
        `is-${step.state}`,
        idx === 0 ? 'is-first' : idx === steps.length - 1 ? 'is-last' : 'is-mid',
      ]"
    >
      <template v-if="size === 'full'">
        <component
          :is="step.icon"
          class="size-3 shrink-0"
        />
        <span>{{ step.label }}</span>
      </template>
      <span
        v-else
        class="sd-prog-letter"
      >{{ step.short }}</span>
    </span>
  </span>
</template>

<style scoped>
.sd-prog {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  background: var(--sd-bg);
  padding: 2px;
  border-radius: 5px;
}

.sd-prog-seg {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  box-sizing: border-box;
  white-space: nowrap;
}

/* Compact mode: miniature interlocking >>> chevrons (C > [V >] Done/In progress/Withdrawn) */
.sd-prog.is-compact .sd-prog-seg {
  height: 15px;
  font-size: 9px;
  font-weight: 700;
  line-height: 1;
}

.sd-prog-letter {
  display: inline-block;
  transform: translateX(-0.5px);
}

.sd-prog.is-compact .sd-prog-seg.is-first {
  padding: 0 6px 0 4.5px;
  clip-path: polygon(0 0, calc(100% - 4.5px) 0, 100% 50%, calc(100% - 4.5px) 100%, 0 100%);
  border-top-left-radius: 3px;
  border-bottom-left-radius: 3px;
}

.sd-prog.is-compact .sd-prog-seg.is-mid {
  margin-left: -2.25px;
  padding: 0 6px 0 7.5px;
  clip-path: polygon(0 0, calc(100% - 4.5px) 0, 100% 50%, calc(100% - 4.5px) 100%, 0 100%, 4.5px 50%);
}

.sd-prog.is-compact .sd-prog-seg.is-last {
  margin-left: -2.25px;
  padding: 0 5.5px 0 8px;
  font-weight: 600;
  clip-path: polygon(0 0, 100% 0, 100% 100%, 0 100%, 4.5px 50%);
  border-top-right-radius: 3px;
  border-bottom-right-radius: 3px;
}

.sd-prog.is-compact .sd-prog-seg.is-pending {
  background: var(--sd-panel-2);
  color: var(--sd-text-muted);
  opacity: 0.6;
}

.sd-prog.is-compact .sd-prog-seg.is-ok {
  background: var(--sd-ok-bg);
  color: var(--sd-ok);
}

.sd-prog.is-compact .sd-prog-seg.is-active {
  background: var(--sd-info-bg);
  color: var(--sd-info);
}

.sd-prog.is-compact .sd-prog-seg.is-err {
  background: var(--sd-error-bg);
  color: var(--sd-error);
  font-weight: 600;
}

/* Full mode: labeled interlocking >>> chevrons for participant inspector header */
.sd-prog.is-full .sd-prog-seg {
  gap: 0.22rem;
  font-size: 10px;
  font-weight: 500;
  line-height: 1.25;
  height: 20px;
}

.sd-prog.is-full .sd-prog-seg.is-first {
  padding: 0 0.6rem 0 0.45rem;
  clip-path: polygon(0 0, calc(100% - 6px) 0, 100% 50%, calc(100% - 6px) 100%, 0 100%);
  border-top-left-radius: var(--sd-radius);
  border-bottom-left-radius: var(--sd-radius);
}

.sd-prog.is-full .sd-prog-seg.is-mid {
  margin-left: -3.7px;
  padding: 0 0.6rem 0 0.75rem;
  clip-path: polygon(0 0, calc(100% - 6px) 0, 100% 50%, calc(100% - 6px) 100%, 0 100%, 6px 50%);
}

.sd-prog.is-full .sd-prog-seg.is-last {
  margin-left: -3.7px;
  padding: 0 0.55rem 0 0.75rem;
  clip-path: polygon(0 0, 100% 0, 100% 100%, 0 100%, 6px 50%);
  border-top-right-radius: var(--sd-radius);
  border-bottom-right-radius: var(--sd-radius);
}

.sd-prog.is-full .sd-prog-seg.is-pending {
  background: var(--sd-panel-2);
  color: var(--sd-text-muted);
  opacity: 0.7;
}

.sd-prog.is-full .sd-prog-seg.is-ok {
  background: var(--sd-ok-bg);
  color: var(--sd-ok);
}

.sd-prog.is-full .sd-prog-seg.is-active {
  background: var(--sd-info-bg);
  color: var(--sd-info);
}

.sd-prog.is-full .sd-prog-seg.is-err {
  background: var(--sd-error-bg);
  color: var(--sd-error);
}
</style>
