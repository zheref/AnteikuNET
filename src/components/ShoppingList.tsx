import * as React from "react"
import type { Board } from "../../ops/intranet/household.mts"
import type { Submit } from "./HouseholdForm"
import { useLanguage } from "./Language"

export default function ShoppingList({ board, submit }: { board: Board; submit: Submit }) {
  const { t } = useLanguage()
  const [title, setTitle] = React.useState("")
  const [invalid, setInvalid] = React.useState(false)
  const [history, setHistory] = React.useState(false)
  const items = board.items.filter(i => i.kind === "shopping")
  const open = items.filter(i => !i.done)
  const bought = items.filter(i => i.done)
  const label = t("Shopping list", "Lista de compras")
  return <section className="k-panel k-shopping" aria-label={label}>
    <div className="k-heading">
      <span aria-hidden="true">🛒</span><h2>{label}</h2>
      <span className="k-count">{open.length}</span>
    </div>
    <form className="k-quick" onSubmit={async e => {
      e.preventDefault()
      if (!title.trim()) { setInvalid(true); return }
      if (await submit({ action: "create", kind: "shopping", title: title.trim() }, () => setInvalid(true))) {
        setTitle("")
      }
    }}>
      <label>{t("What’s missing?", "¿Qué falta?")}
        <input name="shopping" placeholder={t("Milk, 2 cartons", "Leche, 2 cajas")} required maxLength={240}
          value={title} onChange={e => { setTitle(e.target.value); setInvalid(false) }} aria-invalid={invalid} />
      </label>
      <button className="k-primary" aria-label={t("Add to shopping list", "Añadir a la lista de compras")}>＋</button>
    </form>
    {invalid && <p role="alert">{t("Enter an item.", "Escribe un producto.")}</p>}
    {!items.length && <p>{t("Your list is empty.", "La lista está vacía.")}</p>}
    <ul>{[...open, ...(history ? bought : [])].map(item => (
      <li key={item.id}>
        <label className="k-shopping-line">
          <input type="checkbox" checked={!!item.done}
            onChange={() => void submit({ action: "toggle", id: item.id, version: item.version })} />
          <span className={item.done ? "k-done" : ""}>{item.title}</span>
        </label>
        {item.owner === board.user && <button className="k-remove" aria-label={t("Remove ", "Eliminar ") + item.title}
          onClick={() => {
            if (window.confirm(t("Remove this item?", "¿Eliminar este producto?"))) {
              void submit({ action: "delete", id: item.id, version: item.version })
            }
          }}>×</button>}
      </li>
    ))}</ul>
    {!!bought.length && <button aria-expanded={history} onClick={() => setHistory(!history)}>
      {history ? t("Hide purchased", "Ocultar compras") : t("Purchased", "Comprados")} · {bought.length}
    </button>}
  </section>
}
