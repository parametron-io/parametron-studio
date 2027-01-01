import { useEffect, useRef, useState } from "react";

import { timeZones } from "../../lib/serverSetup";
import { catalogue } from "../../ui";
import { matchingZones } from "./settingsText";

const text = catalogue.serverSettings;

/** Every time zone of the computer, in a field that searches them. */
export function TimeZonePicker({
  id,
  value,
  describedBy,
  invalid,
  readOnly,
  onChange,
}: {
  id: string;
  value: string;
  describedBy?: string;
  invalid: boolean;
  readOnly: boolean;
  onChange: (zone: string) => void;
}) {
  const listId = `${id}-list`;
  const listRef = useRef<HTMLUListElement>(null);
  /** What is typed to search. Null while the list is closed. */
  const [search, setSearch] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const open = search !== null && !readOnly;
  // The list opens with all of them: the text is the chosen one until someone types.
  const shown = open ? matchingZones(timeZones(value).filter(Boolean), search) : [];

  const openAll = () => {
    if (!open && !readOnly) {
      setSearch("");
      setActive(Math.max(0, timeZones(value).filter(Boolean).indexOf(value)));
    }
  };
  const choose = (zone: string | undefined) => {
    if (zone) {
      onChange(zone);
      setSearch(null);
    }
  };

  useEffect(() => {
    if (open) {
      listRef.current?.children[active]?.scrollIntoView?.({ block: "nearest" });
    }
  }, [active, open]);

  return (
    <div className="settings-zone">
      <input
        id={id}
        className={`ui-input ui-select${invalid ? " ui-input-invalid" : ""}`}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && shown[active] ? `${listId}-${active}` : undefined}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        autoComplete="off"
        spellCheck={false}
        readOnly={readOnly}
        placeholder={open ? value || text.zoneFind : text.zoneMissing}
        value={open ? search : value}
        onClick={openAll}
        onBlur={() => setSearch(null)}
        onChange={(event) => {
          // The first letter replaces the chosen zone, which was only shown.
          const typed = event.target.value;
          setSearch(open || !typed.startsWith(value) ? typed : typed.slice(value.length));
          setActive(0);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            if (!open) {
              openAll();
            } else if (shown.length > 0) {
              const step = event.key === "ArrowDown" ? 1 : -1;
              setActive((active + step + shown.length) % shown.length);
            }
          } else if (event.key === "Enter" && open) {
            event.preventDefault();
            choose(shown[active]);
          } else if (event.key === "Escape" && open) {
            event.preventDefault();
            setSearch(null);
          }
        }}
      />
      <ul
        ref={listRef}
        id={listId}
        role="listbox"
        aria-label={text.zoneList}
        className="settings-zone-list"
        hidden={!open}
        // The field keeps the focus, also when the list is scrolled.
        onMouseDown={(event) => event.preventDefault()}
      >
        {shown.map((zone, index) => (
          <li
            key={zone}
            id={`${listId}-${index}`}
            role="option"
            aria-selected={index === active}
            onClick={() => choose(zone)}
          >
            {zone}
          </li>
        ))}
        {open && shown.length === 0 && (
          <li role="option" aria-selected={false} aria-disabled="true">
            {text.zoneNone}
          </li>
        )}
      </ul>
    </div>
  );
}
