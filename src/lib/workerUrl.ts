const DEFAULT_CRM_WORKER_URL = 'https://crm-fireflies.designflow.app'

export function buildCrmWorkerUrl(path: string): string {
  const configured = import.meta.env.VITE_CRM_WORKER_URL?.trim().replace(/\/+$/, '')
  const base = configured || DEFAULT_CRM_WORKER_URL
  return `${base}/${path.replace(/^\/+/, '')}`
}
