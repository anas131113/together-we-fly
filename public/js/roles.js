// Shared role metadata + inline SVG icons (used by /play and /screen).
import { t } from './i18n.js';
export const ROLES = ['left', 'right', 'engine', 'shield', 'laser'];

export const ROLE_META = {
  left: { color: 'var(--left)', rgb: 'var(--left-rgb)', get label() { return t('role.left.label'); }, get short() { return t('role.left.short'); }, get hint() { return t('role.left.hint'); } },
  right: { color: 'var(--right)', rgb: 'var(--right-rgb)', get label() { return t('role.right.label'); }, get short() { return t('role.right.short'); }, get hint() { return t('role.right.hint'); } },
  engine: { color: 'var(--engine)', rgb: 'var(--engine-rgb)', get label() { return t('role.engine.label'); }, get short() { return t('role.engine.short'); }, get hint() { return t('role.engine.hint'); } },
  shield: { color: 'var(--shield)', rgb: 'var(--shield-rgb)', get label() { return t('role.shield.label'); }, get short() { return t('role.shield.short'); }, get hint() { return t('role.shield.hint'); } },
  laser: { color: 'var(--laser)', rgb: 'var(--laser-rgb)', get label() { return t('role.laser.label'); }, get short() { return t('role.laser.short'); }, get hint() { return t('role.laser.hint'); } },
};

const svg = (inner) =>
  `<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;

export const ROLE_ICONS = {
  left: svg(`
    <path d="M38 14 20 32l18 18"/>
    <path d="M50 22 40 32l10 10" opacity=".45"/>
    <circle cx="32" cy="32" r="29" opacity=".18"/>`),
  right: svg(`
    <path d="m26 14 18 18-18 18"/>
    <path d="m14 22 10 10-10 10" opacity=".45"/>
    <circle cx="32" cy="32" r="29" opacity=".18"/>`),
  engine: svg(`
    <path d="M32 8c7 6 10 14 10 22v10H22V30c0-8 3-16 10-22Z"/>
    <circle cx="32" cy="27" r="4"/>
    <path d="M22 34l-7 8v6l7-3M42 34l7 8v6l-7-3"/>
    <path d="M27 46c0 5 2 8 5 11 3-3 5-6 5-11" opacity=".55"/>`),
  shield: svg(`
    <path d="M32 7 12 15v15c0 13 8.5 22.5 20 27 11.5-4.5 20-14 20-27V15L32 7Z"/>
    <path d="M32 16 20 21v9c0 8 5 14 12 17" opacity=".45"/>`),
  laser: svg(`
    <circle cx="32" cy="32" r="20"/>
    <circle cx="32" cy="32" r="6"/>
    <path d="M32 4v12M32 48v12M4 32h12M48 32h12"/>`),
};
