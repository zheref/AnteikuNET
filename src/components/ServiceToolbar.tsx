import * as React from "react"
import type { ServiceGroup } from "../lib/services"

interface ToolbarProps {
  groups: ServiceGroup[]
  groupId: string
  onGroup(id: string): void
  search: React.RefObject<HTMLInputElement>
  query: string
  onSearch(query: string): void
  list: boolean
  onLayout(list: boolean): void
}

const ServiceToolbar: React.FC<ToolbarProps> = ({ groups, groupId, onGroup, search, query, onSearch, list, onLayout }) => (
  <div className="toolbar">
    <div className="filters" role="group" aria-label="Product platforms">
      <button type="button" aria-pressed={!groupId} onClick={() => onGroup("")}>All products</button>
      {groups.map(group => (
        <button key={group.id} type="button" aria-pressed={group.id === groupId} onClick={() => onGroup(group.id)}>
          {group.name ?? "Other"}
        </button>
      ))}
    </div>
    <label className="search">
      <svg width="20" height="20" aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round">
        <circle cx="10.5" cy="10.5" r="7" />
        <path d="m16 16 5 5" />
      </svg>
      <input ref={search} type="search" aria-label="Search products" placeholder="Search products" value={query} onChange={e => onSearch(e.target.value)} />
    </label>
    <div className="views" role="group" aria-label="Product layout">
      <button type="button" aria-label="Grid view" title="Grid view" aria-pressed={!list} onClick={() => onLayout(false)}>
        <svg width="19" height="19" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <rect x="1" y="1" width="7.5" height="7.5" rx="2" />
          <rect x="11.5" y="1" width="7.5" height="7.5" rx="2" />
          <rect x="1" y="11.5" width="7.5" height="7.5" rx="2" />
          <rect x="11.5" y="11.5" width="7.5" height="7.5" rx="2" />
        </svg>
      </button>
      <button type="button" aria-label="List view" title="List view" aria-pressed={list} onClick={() => onLayout(true)}>
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="M2 4h.2M2 10h.2M2 16h.2M7 4h11M7 10h11M7 16h11" />
        </svg>
      </button>
    </div>
  </div>
)

export default ServiceToolbar
