import { computed, ref, watch, type Ref } from 'vue'
import { getJson, HttpError, patchJson, putJson } from '@/lib/http'
import type { ConfigDoc, FactoryConfig, Repo } from '@shared/types'

export type ConfigMode = 'form' | 'yaml'

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

function messageLines(e: unknown): string[] {
  const msg = e instanceof Error ? e.message : String(e)
  return msg.split('\n').map((l) => l.trim()).filter(Boolean)
}

/** One repo's details and its factory.yaml, edited as a form or as raw YAML (SPEC §7). */
export function useConfig(repoId: Ref<number>) {
  const repo = ref<Repo | null>(null)
  const branches = ref<string[]>([])
  const doc = ref<ConfigDoc | null>(null)
  const loading = ref(true)
  const loadError = ref<string | null>(null)

  // Repo details drafts.
  const github = ref('')
  const defaultBranch = ref('')
  const repoMessage = ref<string | null>(null)
  const repoError = ref<string | null>(null)
  const repoSaving = ref(false)

  // factory.yaml drafts: the form and the YAML text are kept separately until saved.
  const mode = ref<ConfigMode>('form')
  const form = ref<FactoryConfig | null>(null)
  const text = ref('')
  const saving = ref(false)
  const saveProblems = ref<string[]>([])
  const saveMessage = ref<string | null>(null)

  const formDirty = computed(() => !!doc.value && !!form.value && !same(form.value, doc.value.config))
  const textDirty = computed(() => !!doc.value && text.value !== doc.value.text)
  /** The view that is not shown has edits that a save from the shown view would discard. */
  const otherDirty = computed(() => (mode.value === 'form' ? textDirty.value : formDirty.value))
  const currentDirty = computed(() => (mode.value === 'form' ? formDirty.value : textDirty.value))

  function applyDoc(d: ConfigDoc) {
    doc.value = d
    form.value = clone(d.config)
    text.value = d.text
  }

  async function load() {
    loading.value = true
    loadError.value = null
    try {
      const id = repoId.value
      const [all, br, cfg] = await Promise.all([
        getJson<Repo[]>('/repos'),
        getJson<{ branches: string[]; default: string }>(`/repos/${id}/branches`).catch(() => ({ branches: [] as string[], default: '' })),
        getJson<ConfigDoc>(`/repos/${id}/config`),
      ])
      const r = all.find((x) => x.id === id) ?? null
      if (!r) throw new Error(`No repo with id ${id}`)
      repo.value = r
      github.value = r.github ?? ''
      defaultBranch.value = r.defaultBranch
      branches.value = br.branches.includes(r.defaultBranch) ? br.branches : [r.defaultBranch, ...br.branches]
      applyDoc(cfg)
    } catch (e) {
      loadError.value = messageLines(e).join(' ')
    } finally {
      loading.value = false
    }
  }

  async function patchRepo(body: { github?: string | null; defaultBranch?: string }, done: string) {
    repoSaving.value = true
    repoMessage.value = null
    repoError.value = null
    try {
      const r = await patchJson<Repo>(`/repos/${repoId.value}`, body)
      repo.value = r
      github.value = r.github ?? ''
      defaultBranch.value = r.defaultBranch
      repoMessage.value = done
    } catch (e) {
      repoError.value = messageLines(e).join(' ')
    } finally {
      repoSaving.value = false
    }
  }

  const saveGithub = () => patchRepo({ github: github.value.trim() || null }, 'GitHub repo saved')
  const saveDefaultBranch = () => patchRepo({ defaultBranch: defaultBranch.value }, 'Default branch saved')

  async function saveConfig(commit: boolean) {
    saving.value = true
    saveProblems.value = []
    saveMessage.value = null
    try {
      const body = mode.value === 'form' ? { config: form.value, commit } : { text: text.value, commit }
      const d = await putJson<ConfigDoc>(`/repos/${repoId.value}/config`, body)
      applyDoc(d)
      saveMessage.value = commit ? 'Saved and committed' : 'Saved'
    } catch (e) {
      saveProblems.value = e instanceof HttpError || e instanceof Error ? messageLines(e) : ['Could not save']
    } finally {
      saving.value = false
    }
  }

  /** Throw away the drafts in both views. */
  function discard() {
    if (doc.value) applyDoc(doc.value)
    saveProblems.value = []
    saveMessage.value = null
  }

  // A new edit hides the last "Saved" line.
  watch([form, text], () => { if (currentDirty.value) saveMessage.value = null }, { deep: true })
  watch(repoId, load, { immediate: true })

  return {
    repo, branches, doc, loading, loadError,
    github, defaultBranch, repoMessage, repoError, repoSaving, saveGithub, saveDefaultBranch,
    mode, form, text, saving, saveProblems, saveMessage,
    formDirty, textDirty, otherDirty, currentDirty,
    saveConfig, discard, load,
  }
}
