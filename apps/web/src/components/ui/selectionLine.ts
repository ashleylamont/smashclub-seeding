/**
 * One line per strip. Keep its position in content coordinates, so scrolling
 * the strip never needs a measurement or a second animation. Observe Radix's
 * committed state (including uncontrolled tabs) rather than pointer presses.
 */
export function trackSelection(strip: HTMLElement, selector: string) {
  let selected: HTMLElement | null = null;
  let bottom = 0;
  let stripWidth = 0;
  const edges = () => {
    strip.toggleAttribute('data-more-start', strip.scrollLeft > 1);
    strip.toggleAttribute(
      'data-more-end',
      strip.scrollWidth - strip.clientWidth - strip.scrollLeft > 1,
    );
  };
  function update() {
    const next = strip.querySelector<HTMLElement>(selector);
    edges();
    if (!next || !next.offsetWidth) {
      strip.removeAttribute('data-selection-line');
      selected = null;
      return;
    }
    const x = next.offsetLeft;
    const y = next.offsetTop + next.offsetHeight;
    const width = next.offsetWidth;
    const line = `translate(${x}px, ${y}px) scaleX(${width})`;
    // A narrower strip can hide a tab without moving its underline in content coordinates.
    if (
      next === selected &&
      stripWidth === strip.clientWidth &&
      strip.style.getPropertyValue('--selection-line') === line
    )
      return;
    stripWidth = strip.clientWidth;

    // Snap on first paint, reflow and changes between rows on narrow screens.
    strip.dataset.selectionLine = selected && next !== selected && bottom === y ? 'move' : 'still';
    strip.style.setProperty('--selection-line', line);
    if (x < strip.scrollLeft || x + width > strip.scrollLeft + stripWidth) {
      strip.scrollLeft = Math.max(0, x - 8);
      edges();
    }
    selected = next;
    bottom = y;
  }

  const resize = new ResizeObserver(update);
  function measureItems() {
    resize.disconnect();
    resize.observe(strip);
    for (const item of strip.children) resize.observe(item);
    update();
  }
  measureItems();
  const changes = new MutationObserver((records) => {
    if (records.some((record) => record.type === 'childList' && record.target === strip))
      measureItems();
    else update();
  });
  changes.observe(strip, {
    subtree: true,
    childList: true,
    attributeFilter: ['data-state', 'aria-current', 'aria-selected'],
  });
  strip.addEventListener('scroll', edges, { passive: true });
  return () => {
    resize.disconnect();
    changes.disconnect();
    strip.removeEventListener('scroll', edges);
  };
}
