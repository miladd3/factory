import { createRouter, createWebHistory } from 'vue-router'
import BoardView from '@/views/BoardView.vue'

export default createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'board', component: BoardView },
    { path: '/tasks/:id', name: 'task', component: () => import('@/views/TaskView.vue') },
    { path: '/review/new', name: 'review-start', component: () => import('@/views/ReviewStartView.vue') },
    { path: '/review', name: 'review', component: () => import('@/views/ReviewView.vue') },
    { path: '/repos/:id/settings', name: 'settings', component: () => import('@/views/SettingsView.vue') },
  ],
})
