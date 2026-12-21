/** `sidebar` namespace dictionaries for shell controls and global panels. */

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'brand.wordmark': 'hdemirbass',
  'brand.badge': 'STUDYCLUB',
  'panels.unpinTooltip': '从左侧栏取消固定',
  'panels.unpin': '从侧边栏取消固定{name}',
  'session.new': '新建聊天',
  'session.new.label': '新建聊天',
  'toggle.open': '打开侧边栏',
  'toggle.collapse': '收起侧边栏',
  'panels.label': '全局面板',
  'panels.studyTools': '学习工具',
  'navigation.label': '导航',
  'panels.more': '更多',
  'brand.fullName': 'hdemirbassstudyclub',
} satisfies Record<string, string>

/** The sidebar namespace key union. */
export type SidebarKey = keyof typeof zh

/** English dictionary, checked complete against the zh key set. */
export const en = {
  'brand.wordmark': 'hdemirbass',
  'brand.badge': 'STUDYCLUB',
  'panels.unpinTooltip': 'Unpin from left sidebar',
  'panels.unpin': 'Unpin {name} from sidebar',
  'session.new': 'New Chat',
  'session.new.label': 'New chat',
  'toggle.open': 'Open sidebar',
  'toggle.collapse': 'Collapse sidebar',
  'panels.label': 'Global panels',
  'panels.studyTools': 'Study Tools',
  'navigation.label': 'Navigation',
  'panels.more': 'More',
  'brand.fullName': 'hdemirbassstudyclub',
} satisfies Record<SidebarKey, string>

/** Turkish sidebar labels for the localized study-tools group. */
export const tr: Record<SidebarKey, string> = {
  ...en,
  'brand.wordmark': 'hdemirbass',
  'brand.badge': 'STUDYCLUB',
  'session.new': 'Yeni sohbet',
  'session.new.label': 'Yeni sohbet',
  'panels.studyTools': 'Çalışma araçları',
  'panels.more': 'Daha fazla',
  'brand.fullName': 'hdemirbassstudyclub',
}

/** Japanese copy, checked against the English keys. */
export const ja = {
  'brand.wordmark': 'hdemirbass',
  'brand.badge': 'STUDYCLUB',
  'panels.unpinTooltip': '左サイドバーから固定解除',
  'panels.unpin': '{name}をサイドバーから固定解除',
  'session.new': '新規セッション',
  'session.new.label': '新規セッション',
  'toggle.open': 'サイドバーを開く',
  'toggle.collapse': 'サイドバーを折りたたむ',
  'panels.label': 'グローバルパネル',
  'panels.studyTools': '学習ツール',
  'navigation.label': 'ナビゲーション',
  'panels.more': '詳細',
  'brand.fullName': 'hdemirbassstudyclub',
} satisfies Record<keyof typeof en, string>

/** Spanish dictionary, checked against the English keys. */
export const es = {
  'brand.wordmark': 'hdemirbass',
  'brand.badge': 'STUDYCLUB',
  'panels.unpinTooltip': 'Desanclar de la barra lateral izquierda',
  'panels.unpin': 'Desfijar {name} de la barra lateral',
  'session.new': 'Nueva sesión',
  'session.new.label': 'Nueva sesión',
  'toggle.open': 'Abrir barra lateral',
  'toggle.collapse': 'Contraer barra lateral',
  'panels.label': 'Paneles globales',
  'panels.studyTools': 'Herramientas de estudio',
  'navigation.label': 'Navegación',
  'panels.more': 'Avanzado',
  'brand.fullName': 'hdemirbassstudyclub',
} satisfies Record<keyof typeof en, string>

/** French dictionary, checked against the English keys. */
export const fr = {
  'brand.wordmark': 'hdemirbass',
  'brand.badge': 'STUDYCLUB',
  'panels.unpinTooltip': "Retirer l'épingle de la barre latérale gauche",
  'panels.unpin': 'Désépingler {name} de la barre latérale',
  'session.new': 'Nouvelle séance',
  'session.new.label': 'Nouvelle séance',
  'toggle.open': 'Ouvrir la barre latérale',
  'toggle.collapse': 'Réduire la barre latérale',
  'panels.label': 'Panneaux globaux',
  'panels.studyTools': 'Outils d’étude',
  'navigation.label': 'Navigation',
  'panels.more': 'Avancé',
  'brand.fullName': 'hdemirbassstudyclub',
} satisfies Record<keyof typeof en, string>

/** German dictionary, checked against the English keys. */
export const de = {
  'brand.wordmark': 'hdemirbass',
  'brand.badge': 'STUDYCLUB',
  'panels.unpinTooltip': 'Von der linken Seitenleiste lösen',
  'panels.unpin': '{name} von der Seitenleiste lösen',
  'session.new': 'Neue Sitzung',
  'session.new.label': 'Neue Sitzung',
  'toggle.open': 'Seitenleiste öffnen',
  'toggle.collapse': 'Seitenleiste einklappen',
  'panels.label': 'Globale Bereiche',
  'panels.studyTools': 'Lernwerkzeuge',
  'navigation.label': 'Navigation',
  'panels.more': 'Erweitert',
  'brand.fullName': 'hdemirbassstudyclub',
} satisfies Record<keyof typeof en, string>

/** Russian dictionary, checked against the English keys. */
export const ru = {
  'brand.wordmark': 'hdemirbass',
  'brand.badge': 'STUDYCLUB',
  'panels.unpinTooltip': 'Открепить от левой боковой панели',
  'panels.unpin': 'Открепить {name} от боковой панели',
  'session.new': 'Новая сессия',
  'session.new.label': 'Новая сессия',
  'toggle.open': 'Открыть боковую панель',
  'toggle.collapse': 'Свернуть боковую панель',
  'panels.label': 'Глобальные панели',
  'panels.studyTools': 'Учебные инструменты',
  'navigation.label': 'Навигация',
  'panels.more': 'Дополнительно',
  'brand.fullName': 'hdemirbassstudyclub',
} satisfies Record<keyof typeof en, string>

/** Portuguese dictionary, checked against the English keys. */
export const pt = {
  'brand.wordmark': 'hdemirbass',
  'brand.badge': 'STUDYCLUB',
  'panels.unpinTooltip': 'Soltar da barra lateral esquerda',
  'panels.unpin': 'Desafixar {name} da barra lateral',
  'session.new': 'Nova sessão',
  'session.new.label': 'Nova sessão',
  'toggle.open': 'Abrir barra lateral',
  'toggle.collapse': 'Recolher barra lateral',
  'panels.label': 'Painéis globais',
  'panels.studyTools': 'Ferramentas de estudo',
  'navigation.label': 'Navegação',
  'panels.more': 'Avançado',
  'brand.fullName': 'hdemirbassstudyclub',
} satisfies Record<keyof typeof en, string>
