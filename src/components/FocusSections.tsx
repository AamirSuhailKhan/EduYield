import React from 'react';

/** Focus controls keep the underlying forms mounted and preserve in-progress inputs. */
export function FocusSections({ items, value, onChange }: {
  items: { id: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
}) {
  return <nav className="ey-focus-sections" aria-label="Page sections">
    <span className="ey-focus-label">VIEW</span>
    {items.map(item => <button type="button" key={item.id} aria-pressed={value === item.id} aria-controls={`ey-panel-${item.id}`} onClick={() => onChange(item.id)}>{item.label}</button>)}
    <button type="button" aria-pressed={value === 'all'} onClick={() => onChange('all')}>All sections</button>
  </nav>;
}
