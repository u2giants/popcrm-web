import { describe, expect, it, vi } from 'vitest'
import { isAdministrator } from '@/auth/adminAccess'
import { NAV_SECTIONS, visibleNavSections } from './navigation'

vi.mock('@/auth/auth', () => ({ useAuth: vi.fn() }))

const DATA_ADMIN = '/data-admin'

function paths(sections: ReturnType<typeof visibleNavSections>): string[] {
  return sections.flatMap((section) => section.items.map((item) => item.to))
}

describe('Data Admin is for administrators', () => {
  it('an administrator sees Data Admin on desktop and mobile', () => {
    expect(paths(visibleNavSections({ admin: true, mobile: false }))).toContain(DATA_ADMIN)
    expect(paths(visibleNavSections({ admin: true, mobile: true }))).toContain(DATA_ADMIN)
  })

  it.each([
    ['sales', ['sales']],
    ['licensing', ['licensing']],
    ['viewer', ['viewer']],
    ['no roles', undefined],
  ])('a user with %s does not see Data Admin', (_name, roles) => {
    const admin = isAdministrator(roles ? { roles } : undefined)
    expect(admin).toBe(false)
    expect(paths(visibleNavSections({ admin, mobile: false }))).not.toContain(DATA_ADMIN)
    expect(paths(visibleNavSections({ admin, mobile: true }))).not.toContain(DATA_ADMIN)
  })

  it('every other item is unaffected by the administrator rule', () => {
    const allItems = NAV_SECTIONS.flatMap((section) => section.items)
    const nonAdminPaths = allItems.filter((item) => !item.adminOnly && !item.mobileOnly).map((item) => item.to)
    const shownToSales = paths(visibleNavSections({ admin: false, mobile: false }))
    for (const to of nonAdminPaths) {
      expect(shownToSales).toContain(to)
    }
    expect(paths(visibleNavSections({ admin: true, mobile: false })).filter((to) => to !== DATA_ADMIN)).toEqual(shownToSales)
  })

  it('mobile-only items still show only in the mobile sheet', () => {
    expect(paths(visibleNavSections({ admin: true, mobile: false }))).not.toContain('/triage')
    expect(paths(visibleNavSections({ admin: false, mobile: true }))).toContain('/triage')
  })
})
