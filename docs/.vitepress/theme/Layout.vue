<script setup>
import DefaultTheme from 'vitepress/theme'
import { useData } from 'vitepress'
import HomeScene from './HomeScene.vue'

const { frontmatter } = useData()
</script>

<template>
  <DefaultTheme.Layout :class="{ 'has-town': frontmatter.layout === 'home' }">
    <!-- The home page's scene, behind everything (HomeScene.vue) -->
    <template #layout-top>
      <HomeScene v-if="frontmatter.layout === 'home'" />
    </template>
  </DefaultTheme.Layout>
</template>
