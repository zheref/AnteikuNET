import * as React from "react"

export default function KazokuTitle({ demo }: { demo?: boolean }) {
  return <span className="kazoku-title">
    <span lang="ja">家族</span>
    <span>Kazoku{demo && " · Demo"}</span>
  </span>
}
