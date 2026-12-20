// optional widget parts load on first use, outside the core bundle budget (ADR 0003); ESM builds split them into chunks
export const loadFlows = () => import('./flows');
export const loadTransfers = () => import('./transfers');
export const loadMentions = () => import('./mentions');
