import { createRouter, createWebHistory } from 'vue-router'
import HomeView from '@/views/HomeView.vue'

export default createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'home', component: HomeView },
    { path: '/board', name: 'board', component: () => import('@/views/BoardView.vue') },
    { path: '/tasks/:id', name: 'task', component: () => import('@/views/TaskView.vue') },
    { path: '/tasks/:id/preview', name: 'preview', component: () => import('@/views/PreviewView.vue') },
    { path: '/review/new', name: 'review-start', component: () => import('@/views/ReviewStartView.vue') },
    // A review needs a key, a PR or a branch; without them, start one.
    { path: '/review', name: 'review', component: () => import('@/views/ReviewView.vue'),
      beforeEnter: (to) => (to.query.key || to.query.head || to.query.pr ? true : { path: '/review/new' }) },
    { path: '/repos/:id/settings', name: 'settings', component: () => import('@/views/SettingsView.vue') },
  ],
})
