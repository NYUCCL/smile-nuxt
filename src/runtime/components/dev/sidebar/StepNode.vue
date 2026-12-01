<script setup>
import { Flag, Leaf } from 'lucide-vue-next'
/**
 * Props for StepNode component
 * @typedef {object} StepNodeProps
 * @property {object} state - The state object for this node
 * @property {number} index - The index of this node among siblings
 * @property {number} total - The total number of siblings
 * @property {Function} isNodeSelected - Function to check if node is selected
 * @property {number} depth - The current depth in the tree
 * @property {number} maxDepth - The maximum depth to render
 * @property {Array} verticalLines - Array indicating where to draw vertical lines
 */
const props = defineProps({
  state: Object,
  index: Number,
  total: Number,
  isNodeSelected: Function,
  depth: {
    type: Number,
    default: 1,
  },
  maxDepth: {
    type: Number,
    default: 5,
  },
  verticalLines: {
    type: Array,
    default: () => [],
  },
})

const emit = defineEmits(['node-click'])

/**
 * Emits node-click event with the node's path
 */
const handleClick = () => {
  emit('node-click', props.state.path)
}

/**
 * Which connector a node gets: the first node of the whole tree opens it,
 * the last of a list closes its list, every other one joins the line.
 * @param {number} index - Index of the node
 * @param {number} total - Total siblings
 * @param {number} depth - Current depth
 * @returns {'first'|'last'|'mid'} The connector
 */
const getBranchType = (index, total, depth) => {
  if (index === 0 && depth === 1) return 'first'
  if (index === total - 1) return 'last'
  return 'mid'
}

/**
 * Returns the vertical lines array for children
 * @param {Array} verticalLines - Current vertical lines
 * @param {number} index - Index of this node
 * @param {number} total - Total siblings
 * @returns {Array} New vertical lines array for children
 */
const getChildVerticalLines = (verticalLines, index, total) => {
  const newLines = [...verticalLines]
  newLines.push(index < total - 1)
  return newLines
}
</script>

<template>
  <!-- Tree node item -->
  <li class="sd-tree-node">
    <div
      class="sd-tree-line"
      :class="{
        'sd-node-selected': isNodeSelected(state.path),
      }"
      @click="handleClick"
    >
      <!-- One column per ancestor: its line carries on down if it has more children -->
      <span
        v-for="(hasLine, i) in verticalLines"
        :key="i"
        class="sd-tree-guide"
        :class="{ 'is-lined': hasLine }"
      />
      <span
        class="sd-tree-branch"
        :data-branch="getBranchType(index, total, depth)"
      />
      <span
        class="sd-node-path"
        :class="{ 'sd-leaf-state': !state.isLeaf }"
      >
        <span class="sd-node-name">{{ state.path }}</span>
        <Flag
          v-if="state.isFirstLeaf"
          class="sd-home-icon"
        />
        <Leaf
          v-else-if="state.isLeaf"
          class="sd-leaf-icon"
        />
      </span>
    </div>

    <!-- Recursive tree nodes, but limit depth -->
    <ul
      v-if="state.rows && state.rows.length > 0 && depth < maxDepth"
      class="sd-children"
    >
      <StepNode
        v-for="(childState, childIndex) in state.rows"
        :key="childIndex"
        :state="childState"
        :index="childIndex"
        :total="state.rows.length"
        :is-node-selected="isNodeSelected"
        :depth="depth + 1"
        :max-depth="maxDepth"
        :vertical-lines="getChildVerticalLines(verticalLines, index, total)"
        @node-click="$emit('node-click', $event)"
      />
    </ul>
  </li>
</template>

<style scoped>
.sd-tree-node {
  list-style: none;
  margin: 0;
  padding: 0;
}

/* A row. The rows touch, so the connectors of one meet those of the next. */
.sd-tree-line {
  --sd-tree-col: 16px; /* one level of the tree */
  --sd-tree-x: 6px; /* where a level's line is, within its column */
  --sd-tree-ink: color-mix(in oklab, var(--sd-text-muted) 55%, transparent);
  display: flex;
  align-items: center;
  height: 22px;
  padding: 0 10px 0 12px;
  white-space: pre;
  cursor: pointer;
}

/* An ancestor's column: empty, or its line passing through */
.sd-tree-guide,
.sd-tree-branch {
  position: relative;
  flex: none;
  align-self: stretch;
  width: var(--sd-tree-col);
}
.sd-tree-guide.is-lined::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: var(--sd-tree-x);
  border-left: 1px solid var(--sd-tree-ink);
}

/* The node's own connector, drawn in the same column the guides use */
.sd-tree-branch::before,
.sd-tree-branch::after {
  content: '';
  position: absolute;
  left: var(--sd-tree-x);
}
/* joins the line: the line passes, with a stub to the node */
.sd-tree-branch[data-branch='mid']::before {
  top: 0;
  bottom: 0;
  border-left: 1px solid var(--sd-tree-ink);
}
.sd-tree-branch[data-branch='mid']::after {
  top: 50%;
  right: 0;
  border-top: 1px solid var(--sd-tree-ink);
}
/* opens the tree: from the node, down */
.sd-tree-branch[data-branch='first']::before {
  top: 50%;
  bottom: 0;
  right: 0;
  border-left: 1px solid var(--sd-tree-ink);
  border-top: 1px solid var(--sd-tree-ink);
  border-top-left-radius: 4px;
}
/* closes a list: from above, to the node */
.sd-tree-branch[data-branch='last']::before {
  top: 0;
  bottom: calc(50% - 1px);
  right: 0;
  border-left: 1px solid var(--sd-tree-ink);
  border-bottom: 1px solid var(--sd-tree-ink);
  border-bottom-left-radius: 4px;
}

/* The node's name and its mark. Hover and selection tint this, not the
   whole row, so they never cover the connectors. */
.sd-node-path {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 18px;
  margin-left: 2px;
  padding: 0 6px;
  border-radius: var(--sd-radius);
  font-weight: 400;
  line-height: 1;
}
.sd-tree-line:hover .sd-node-path {
  background-color: var(--sd-hover);
}
.sd-node-selected .sd-node-path {
  background-color: var(--sd-selected);
  color: var(--sd-selected-fg);
}
.sd-node-selected:hover .sd-node-path {
  background-color: var(--sd-selected-hover);
}

/* A block (not a step) is quieter */
.sd-leaf-state .sd-node-name {
  opacity: 0.5;
}

.sd-node-path svg {
  flex: none;
  width: 12px;
  height: 12px;
}
.sd-leaf-icon {
  color: var(--sd-step-leaf);
}
.sd-home-icon {
  color: var(--sd-step-home);
}

.sd-children {
  margin: 0;
  padding: 0;
  list-style: none;
}
</style>
