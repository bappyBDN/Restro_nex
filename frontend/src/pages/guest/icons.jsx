/* One drawn icon set for the guest experience: 24px grid, 1.6 stroke, round joins. */
const P = {
  menu: <><path d="M5 3v8a2.5 2.5 0 0 0 5 0V3M7.5 3v18" /><path d="M18 21V3c-2.4 0-4 2.4-4 6.5V14h4" /></>,
  orders: <><path d="M6 3h12v18l-2.5-1.6L13 21l-1-.7-1 .7-2.5-1.6L6 21z" /><path d="M9.5 8h5M9.5 12h5" /></>,
  seating: <path d="M5 4v7.5h14V4M5 8.5h14M7 11.5v8M17 11.5v8M3 11.5h18" />,
  filter: <><path d="M4 7h16M4 17h16" /><circle cx="9" cy="7" r="2.2" fill="currentColor" stroke="none" /><circle cx="15" cy="17" r="2.2" fill="currentColor" stroke="none" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7.5V12l3 2" /></>,
  gift: <><path d="M3.5 8.5h17v4h-17zM5.5 12.5v8h13v-8M12 8.5v12" /><path d="M12 8.5S11 4 8.5 3.6C6 3.2 5.6 7.4 12 8.5zM12 8.5s1-4.5 3.5-4.9c2.5-.4 2.9 3.8-3.5 4.9z" /></>,
  rewards: <><path d="M3.5 8.5h17v4h-17zM5.5 12.5v8h13v-8M12 8.5v12" /><path d="M12 8.5S11 4 8.5 3.6C6 3.2 5.6 7.4 12 8.5zM12 8.5s1-4.5 3.5-4.9c2.5-.4 2.9 3.8-3.5 4.9z" /></>,
  bell: <><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" /><path d="M10 20.5a2 2 0 0 0 4 0" /></>,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></>,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  back: <path d="m15 18-6-6 6-6" />,
  chev: <path d="m9 6 6 6-6 6" />,
  chevDown: <path d="m6 9 6 6 6-6" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  waiter: <><circle cx="12" cy="7.5" r="3.5" /><path d="M5 20.5a7 7 0 0 1 14 0" /></>,
  water: <path d="M12 3.5s6 6.4 6 10.5a6 6 0 0 1-12 0c0-4.1 6-10.5 6-10.5z" />,
  clean: <><path d="M4 20h16" /><path d="M7 20l1.5-6h7L17 20" /><path d="M12 14V4" /><path d="M18 5.5l1 1M19.5 3l-.3 1.3M21 6.5l-1.3.2" /></>,
  bill: <><path d="M7 3h10v18l-5-3-5 3z" /><path d="M10 8h4M10 11.5h4" /></>,
  arrow: <><path d="M5 12h14" /><path d="m13 6 6 6-6 6" /></>,
};

export const Ico = ({ k, s = 20, w = 1.6, className }) => (
  <svg className={className} width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w}
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{P[k]}</svg>
);
