import { useEffect, useRef, useState } from 'react';
import { normalizeTags } from './categorize.js';

/**
 * Tag field: the payment's tags as chips and a box to add more.
 * Enter, comma or leaving the box adds what you typed; Backspace in an empty box removes the last
 * tag; a datalist (listId) suggests tags already in use. onCommit gets the new list of tags.
 */
export default function TagInput({ tags = [], listId, ariaLabel, placeholder = 'Add tag…', onCommit }) {
  const [draft, setDraft] = useState('');
  const box = useRef(null);
  const list = normalizeTags(tags);

  // A different payment or an undo changes the tags from outside: drop a half-typed draft.
  const signature = list.join('\u0000');
  useEffect(() => setDraft(''), [signature]);

  const add = (raw) => {
    const typed = normalizeTags(String(raw ?? '').split(','));
    const next = normalizeTags([...list, ...typed]);
    setDraft('');
    if (next.length !== list.length) onCommit(next);
  };
  const remove = (tag) => onCommit(list.filter((t) => t !== tag));

  return (
    <div className="tag-input" onClick={(e) => e.target === e.currentTarget && box.current?.focus()}>
      {list.map((tag) => (
        <span className="tag" key={tag}>
          <span className="tag-text">{tag}</span>
          <button type="button" className="tag-remove" aria-label={`Remove tag ${tag}`} onClick={() => remove(tag)}>
            <span aria-hidden="true">×</span>
          </button>
        </span>
      ))}
      <input
        ref={box}
        type="text"
        name="tag"
        list={listId}
        className="tag-field"
        aria-label={ariaLabel}
        placeholder={list.length ? '' : placeholder}
        autoComplete="off"
        value={draft}
        onChange={(e) => {
          const next = e.target.value;
          const type = e.nativeEvent?.inputType;
          // picking a datalist suggestion, or typing/pasting a comma, adds the tag at once
          if (!type || type === 'insertReplacementText' || next.includes(',')) add(next);
          else setDraft(next);
        }}
        onBlur={() => draft.trim() && add(draft)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            add(draft);
          } else if (e.key === 'Backspace' && !draft && list.length) {
            remove(list.at(-1));
          } else if (e.key === 'Escape') {
            setDraft('');
            e.currentTarget.blur();
          }
        }}
      />
    </div>
  );
}
