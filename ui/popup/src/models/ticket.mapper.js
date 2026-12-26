import { extractTextFromHtml, escapeHtml, formatLineBreaksForAttribute } from '../utils/formatters.js';

// Statuts officiels Dolibarr (Ticket::STATUS_*) : 0, 1, 2, 3, 5, 7, 8, 9
const TICKET_STATUS_CONFIG = {
    "0": { i18nKey: "ticket_status_0", fallback: "Non lu", color: "#e74c3c" },
    "1": { i18nKey: "ticket_status_1", fallback: "Lu", color: "#3498db" },
    "2": { i18nKey: "ticket_status_2", fallback: "Assigné", color: "#f1c40f" },
    "3": { i18nKey: "ticket_status_3", fallback: "En cours", color: "#f39c12" },
    "5": { i18nKey: "ticket_status_5", fallback: "En attente de retour", color: "#9b59b6" },
    "7": { i18nKey: "ticket_status_7", fallback: "En attente", color: "#f39c12" },
    "8": { i18nKey: "ticket_status_8", fallback: "Fermé", color: "#2ecc71" },
    "9": { i18nKey: "ticket_status_9", fallback: "Annulé", color: "#7f8c8d" }
};

/**
 * Retourne le libellé traduit et la couleur associés à un code statut de ticket Dolibarr.
 * @param {string|number} statusCode - Code numérique du statut (Ticket::STATUS_*)
 * @returns {{ code: string, label: string, color: string }} Informations d'affichage du statut
 */
export function getTicketStatusInfo(statusCode) {
    const code = statusCode !== undefined && statusCode !== null && String(statusCode).trim() !== ""
        ? String(statusCode).trim()
        : "0";
    const entry = TICKET_STATUS_CONFIG[code];
    if (!entry) {
        return { code, label: code, color: "#95a5a6" };
    }
    const i18nLabel = (typeof chrome !== 'undefined' && chrome.i18n && typeof chrome.i18n.getMessage === 'function')
        ? chrome.i18n.getMessage(entry.i18nKey)
        : '';
    return {
        code,
        label: i18nLabel || entry.fallback,
        color: entry.color
    };
}

/**
 * Retourne la liste ordonnée des statuts de ticket disponibles pour l'édition inline.
 * @returns {Array<{ value: string, label: string, color: string }>} Options de statut
 */
export function getTicketStatusOptions() {
    return Object.keys(TICKET_STATUS_CONFIG).map((value) => {
        const { label, color } = getTicketStatusInfo(value);
        return { value, label, color };
    });
}

/**
 * Transforme un ticket brut de l'API Dolibarr en modèle prêt pour l'affichage.
 * @param {Object} apiTicket - Objet ticket renvoyé par l'API Dolibarr
 * @param {Object} state - État global du store (tiers, utilisateurs, profil actif)
 * @returns {Object} Ticket formaté pour le rendu
 */
export function mapTicket(apiTicket, state) {
    const rawStat = apiTicket.fk_statut ?? apiTicket.statut ?? apiTicket.status;
    const { code: stat, label: statusLabelText, color: statusColor } = getTicketStatusInfo(rawStat);

    const ticketRef = apiTicket.ref || apiTicket.track_id || `Ticket #${apiTicket.id}`;
    
    // Resolve Company Name
    let companyName = apiTicket.thirdparty_name || apiTicket.soc_name;
    if (!companyName && apiTicket.fk_soc && state && state.thirdparties) {
        const matchedTiers = state.thirdparties.find(t => String(t.id) === String(apiTicket.fk_soc));
        if (matchedTiers) companyName = matchedTiers.name || matchedTiers.nom;
    }
    if (!companyName && apiTicket.fk_soc) companyName = "Tiers #" + apiTicket.fk_soc;

    // Severity
    const severityMap = {
        "LOW": "Basse",
        "NORMAL": "Normale",
        "HIGH": "Haute",
        "BLOCKING": "Bloquante"
    };
    let severityCode = String(apiTicket.severity_code || "").toUpperCase();
    let severity = severityMap[severityCode] || apiTicket.severity_label || apiTicket.severity_code || "Normal";

    // Date and Elapsed Time
    let dateFormatted = "";
    let elapsedTimeStr = "";
    if (apiTicket.datec) {
        const d = new Date(apiTicket.datec * 1000);
        const DD = String(d.getDate()).padStart(2, '0');
        const MM = String(d.getMonth() + 1).padStart(2, '0');
        const YYYY = d.getFullYear();
        dateFormatted = `${DD}/${MM}/${YYYY}`;
        
        const diffMs = Date.now() - d.getTime();
        if (diffMs > 0) {
            const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
            const diffHrs = Math.floor((diffMs % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
            const diffMins = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
            let tps = [];
            if (diffDays > 0) tps.push(`${diffDays} j`);
            tps.push(`${String(diffHrs).padStart(2,'0')}:${String(diffMins).padStart(2,'0')}`);
            elapsedTimeStr = `Tps: ${tps.join(' ')}`;
        }
    } else if (apiTicket.date_creation) {
        const d = new Date(apiTicket.date_creation * 1000);
        if (!isNaN(d)) dateFormatted = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth()+1).padStart(2, '0')}/${d.getFullYear()}`;
    }

    const progressPct = apiTicket.progress || apiTicket.progression || "0";

    // HTML / Text Cleaning
    let rawMsg = extractTextFromHtml(apiTicket.message);
    const safeSubject = escapeHtml(apiTicket.subject || "Sans titre");
    const safeMessage = escapeHtml(rawMsg);
    const safeMessageAttr = formatLineBreaksForAttribute(safeMessage);
    const searchString = (ticketRef + ' ' + safeSubject + ' ' + (companyName || '')).toLowerCase();
    
    // Assignee initials & photo
    let initials = "?";
    let photoUrl = '';

    if (apiTicket.fk_user_assign && state && state.users) {
        const matchedUser = state.users.find(u => String(u.id) === String(apiTicket.fk_user_assign));
        if (matchedUser) {
            // Initiales
            if (matchedUser.firstname && matchedUser.lastname) {
                initials = matchedUser.firstname.charAt(0).toUpperCase() + matchedUser.lastname.charAt(0).toUpperCase();
            } else if (matchedUser.name) {
                const parts = matchedUser.name.split(' ');
                initials = parts.length > 1 ? parts[0].charAt(0).toUpperCase() + parts[1].charAt(0).toUpperCase() : parts[0].substring(0, 2).toUpperCase();
            } else if (matchedUser.login) {
                initials = matchedUser.login.substring(0, 2).toUpperCase();
            }
            
            // Photo
            if (matchedUser.photo && matchedUser.photo.trim() !== '') {
                photoUrl = matchedUser.photo.trim();
            }
        }
    }

    // Fallbacks from apiTicket directly if present
    if (!photoUrl && apiTicket.user_assign_photo && apiTicket.user_assign_photo.trim() !== '') {
        photoUrl = apiTicket.user_assign_photo.trim();
    }
    
    // Resolve absolute photo URL
    if (photoUrl && !photoUrl.startsWith('http') && !photoUrl.startsWith('//') && state && state.activeProfile) {
        photoUrl = `${state.activeProfile.url}/document.php?modulepart=user&file=${encodeURIComponent(photoUrl)}`;
    }

    // URLs
    let ticketUrl = '#';
    let chatUrl = '#';
    if (state && state.activeProfile) {
        ticketUrl = `${state.activeProfile.url}/ticket/card.php?id=${apiTicket.id}`;
        chatUrl = `${state.activeProfile.url}/ticket/messaging.php?id=${apiTicket.id}`;
    }

    return {
        id: apiTicket.id,
        rawTicket: apiTicket,
        ref: ticketRef,
        stat,
        statusLabelText,
        statusColor,
        companyName,
        severity,
        severityCode: apiTicket.severity_code || '',
        dateFormatted,
        elapsedTimeStr,
        datec: apiTicket.datec || 0,
        progressPct,
        safeSubject,
        safeMessage,
        safeMessageAttr,
        searchString,
        photoUrl,
        initials,
        fk_user_assign: apiTicket.fk_user_assign || '',
        ticketUrl,
        chatUrl
    };
}
