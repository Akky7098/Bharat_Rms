import React, { useEffect, useRef, useState } from "react";

export default function OrderTrackingMultiFilter({ value = "", onChange, options, allLabel, singular, plural, label }) {
  const root = useRef(null);
  const [search, setSearch] = useState("");
  const selected = value.split(",").filter(Boolean);
  const close = () => { root.current.open = false; root.current.querySelector("summary")?.focus(); };
  useEffect(() => {
    const outside = event => { if (root.current && !root.current.contains(event.target)) root.current.open = false; };
    const escape = event => { if (event.key === "Escape" && root.current?.open) { root.current.open = false; root.current.querySelector("summary")?.focus(); } };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, []);
  const toggle = key => onChange(selected.includes(key) ? selected.filter(item => item !== key).join(",") : [...selected, key].join(","));
  const searchText = text => String(text).toLowerCase().replace(label === "Grades" ? /\s+/g : /^\s+|\s+$/g, "");
  const visible = options.filter(([, text]) => searchText(text).includes(searchText(search)));
  return <details className="ot-status-filter" ref={root}>
    <summary aria-label={`Filter ${label.toLowerCase()}`}>{selected.length ? `${selected.length} ${selected.length === 1 ? singular : plural} selected` : allLabel}<span aria-hidden="true">▾</span></summary>
    <div className="ot-status-filter__menu" role="group" aria-label={label}>
      <div className="ot-multi-filter__tools">
        <input type="search" aria-label={`Search ${plural}`} placeholder={`Search ${plural}…`} value={search} onChange={event => setSearch(event.target.value)} />
        <div className="ot-multi-filter__actions">
          <button type="button" onClick={() => onChange(options.map(([key]) => key).join(","))}>Select all</button>
          <button type="button" onClick={() => onChange("")}>Clear all</button>
        </div>
      </div>
      <label><input type="checkbox" checked={!selected.length} onChange={() => onChange("")} />{allLabel}</label>
      {visible.map(([key, text]) => <label key={key}><input type="checkbox" checked={selected.includes(key)} onChange={() => toggle(key)} />{text}</label>)}
      {!visible.length && <p className="ot-multi-filter__empty">No matching {plural}.</p>}
      <button type="button" onClick={close}>Done</button>
    </div>
  </details>;
}
