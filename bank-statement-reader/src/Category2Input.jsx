import { useEffect, useState } from 'react';

/**
 * Free-text Category 2 input with datalist suggestions.
 * Commits on Enter, blur, or selecting a suggestion from the datalist so typing
 * never redraws the chart or filters rows mid-word.
 */
export default function Category2Input({ value, listId, ariaLabel, placeholder = 'For what?', onCommit }) {
  const [draft, setDraft] = useState(value || '');

  useEffect(() => {
    setDraft(value || '');
  }, [value]);

  const commit = (raw) => {
    const clean = String(raw ?? '').replace(/\s+/g, ' ').trim();
    if (clean !== (value || '')) onCommit(clean);
    else setDraft(clean);
  };

  return (
    <input
      type="text"
      name="category2"
      list={listId}
      className={`cat2-input${draft.trim() ? ' changed' : ''}`}
      aria-label={ariaLabel}
      placeholder={placeholder}
      value={draft}
      onChange={(e) => {
        const next = e.target.value;
        setDraft(next);
        const type = e.nativeEvent?.inputType;
        if (!type || type === 'insertReplacementText') commit(next);
      }}
      onBlur={() => commit(draft)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit(draft);
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          setDraft(value || '');
          e.currentTarget.blur();
        }
      }}
    />
  );
}
