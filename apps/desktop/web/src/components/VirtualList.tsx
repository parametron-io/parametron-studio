import { memo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

export interface VirtualListProps<T> {
  items: T[];
  ariaLabel: string;
  emptyMessage?: string;
  itemHeight?: number;
  height?: number;
  overscan?: number;
  selectedIndex?: number | null;
  onSelect?: (index: number, item: T) => void;
  renderItem: (item: T, index: number, selected: boolean) => ReactNode;
  getKey?: (item: T, index: number) => string;
}

/** Fixed-row-height windowed list with desktop keyboard navigation. */
function VirtualListInner<T>({
  items,
  ariaLabel,
  emptyMessage = "No items",
  itemHeight = 32,
  height = 280,
  overscan = 4,
  selectedIndex = null,
  onSelect,
  renderItem,
  getKey,
}: VirtualListProps<T>) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const start = Math.max(0, Math.floor(scrollTop / itemHeight) - overscan);
  const end = Math.min(
    items.length,
    Math.ceil((scrollTop + height) / itemHeight) + overscan,
  );
  const visibleItems = items.slice(start, end);

  const moveSelection = (nextIndex: number) => {
    if (items.length === 0) {
      return;
    }
    const clamped = Math.max(0, Math.min(items.length - 1, nextIndex));
    onSelect?.(clamped, items[clamped]);
    const container = containerRef.current;
    if (container) {
      const rowTop = clamped * itemHeight;
      if (rowTop < container.scrollTop) {
        container.scrollTop = rowTop;
        setScrollTop(rowTop);
      } else if (rowTop + itemHeight > container.scrollTop + height) {
        const nextTop = rowTop + itemHeight - height;
        container.scrollTop = nextTop;
        setScrollTop(nextTop);
      }
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (items.length === 0) {
      return;
    }
    const current = selectedIndex ?? -1;
    const pageSize = Math.max(1, Math.floor(height / itemHeight));
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        moveSelection(current < 0 ? 0 : current + 1);
        break;
      case "ArrowUp":
        event.preventDefault();
        moveSelection(current < 0 ? 0 : current - 1);
        break;
      case "Home":
        event.preventDefault();
        moveSelection(0);
        break;
      case "End":
        event.preventDefault();
        moveSelection(items.length - 1);
        break;
      case "PageDown":
        event.preventDefault();
        moveSelection(current + pageSize);
        break;
      case "PageUp":
        event.preventDefault();
        moveSelection(current - pageSize);
        break;
      case "Enter":
      case " ":
        if (current >= 0 && current < items.length) {
          event.preventDefault();
          onSelect?.(current, items[current]);
        }
        break;
      default:
        break;
    }
  };

  return (
    <div
      ref={containerRef}
      className="virtual-list"
      role="listbox"
      aria-label={ariaLabel}
      tabIndex={0}
      style={{ height, overflowY: "auto" }}
      onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
      onKeyDown={handleKeyDown}
    >
      {items.length === 0 ? (
        <p className="virtual-list-empty">{emptyMessage}</p>
      ) : (
        <div style={{ height: items.length * itemHeight, position: "relative" }}>
          {visibleItems.map((item, offset) => {
            const index = start + offset;
            const selected = index === selectedIndex;
            return (
              <div
                key={getKey ? getKey(item, index) : index}
                role="option"
                aria-selected={selected}
                className={`virtual-list-row${selected ? " virtual-list-row-selected" : ""}`}
                style={{
                  position: "absolute",
                  top: index * itemHeight,
                  height: itemHeight,
                  left: 0,
                  right: 0,
                }}
                onClick={() => onSelect?.(index, item)}
              >
                {renderItem(item, index, selected)}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}


/** Memoized fixed-row-height windowed list. */
export const VirtualList = memo(VirtualListInner) as typeof VirtualListInner;
