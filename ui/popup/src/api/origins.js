import { fetchDoli } from './dolibarr.js';

// Origines créées par l'installation de Dolibarr (table llx_c_input_reason) : seul repère sans le droit « Lire les commandes »
const STANDARD_ORIGIN_CODES = {
    1: 'SRC_INTE',
    2: 'SRC_CAMP_MAIL',
    3: 'SRC_CAMP_PHO',
    4: 'SRC_CAMP_FAX',
    5: 'SRC_COMM',
    6: 'SRC_SHOP',
    7: 'SRC_CAMP_EMAIL',
    8: 'SRC_WOM',
    9: 'SRC_PARTNER',
    10: 'SRC_EMPLOYEE',
    11: 'SRC_SPONSORING',
    12: 'SRC_CUSTOMER'
};

// Table proposée par les options jusqu'à la 23.0.4 : ses identifiants sont faux, et des profils l'ont enregistrée
const OBSOLETE_ORIGIN_LINES = [
    "1 : Campagne d'emailing",
    '2 : Campagne Fax',
    '3 : Campagne Publipostage',
    '4 : Campagne Téléphonique',
    '5 : Contact commercial',
    '6 : Contact entrant',
    '7 : Employé',
    '8 : Internet',
    '9 : Partenaire',
    '10 : Contact en boutique',
    '11 : Parrainage',
    '12 : Bouche à oreille'
];

/**
 * Traduit une origine d'après son code. Une origine ajoutée par le client n'a pas de traduction : elle garde son libellé.
 * @param {string} code - Code Dolibarr de l'origine (SRC_...)
 * @param {string} [label=''] - Libellé du dictionnaire, en anglais pour les origines standard
 * @returns {string} Libellé à afficher
 */
function translateOrigin(code, label = '') {
    return chrome.i18n.getMessage(`origin_${code}`) || label || code;
}

/**
 * Donne les libellés des origines standard de Dolibarr.
 * @returns {Object<string, string>} Libellés par identifiant
 */
export function getStandardOriginLabels() {
    return Object.fromEntries(Object.entries(STANDARD_ORIGIN_CODES).map(([id, code]) => [id, translateOrigin(code)]));
}

/**
 * Retire d'un dictionnaire de profil les lignes de l'ancienne table fausse.
 * @param {string} [dictMap=''] - Dictionnaire du profil, une ligne « ID : libellé » par origine
 * @returns {string} Dictionnaire sans ces lignes
 */
export function dropObsoleteOriginLines(dictMap = '') {
    return (dictMap || '').split(/\r?\n/).filter(line => !OBSOLETE_ORIGIN_LINES.includes(line.trim())).join('\n');
}

/**
 * Lit le dictionnaire saisi dans le profil : « ID : libellé » ou « ID = libellé », un par ligne.
 * @param {string} dictMap - Texte saisi
 * @returns {Object<string, string>} Libellés par identifiant
 */
function parseOriginMap(dictMap) {
    const labels = {};
    dictMap.split(/\r?\n/).forEach(line => {
        const separator = line.includes(':') ? ':' : '=';
        const [key, ...rest] = line.split(separator);
        const id = key.replace(/^id\s*/i, '').trim();
        const label = rest.join(separator).trim();
        if (id && label) labels[id] = label;
    });
    return labels;
}

/**
 * Lit le dictionnaire des origines de Dolibarr.
 * @param {string} apiUrl - URL de l'API Dolibarr
 * @param {Object} headers - En-têtes d'authentification
 * @returns {Promise<Object<string, string>>} Libellés par identifiant, vide sans le droit « Lire les commandes » (HTTP 403)
 */
async function fetchDictionaryLabels(apiUrl, headers) {
    const labels = {};
    try {
        const response = await fetchDoli(`${apiUrl}/setup/dictionary/ordering_origins?limit=500`, { headers });
        const rows = response.ok ? await response.json() : [];
        if (Array.isArray(rows)) rows.forEach(row => { labels[row.rowid] = translateOrigin(row.code, row.label); });
    } catch (e) { console.warn('Erreur fetch origines', e); }
    return labels;
}

/**
 * Lit les choix de l'attribut supplémentaire « origine » quand il a sa propre liste, au lieu du dictionnaire de Dolibarr.
 * @param {string} apiUrl - URL de l'API Dolibarr
 * @param {Object} headers - En-têtes d'authentification
 * @returns {Promise<Object<string, string>>} Libellés par clé, vide si l'attribut suit le dictionnaire ou si l'utilisateur n'est pas administrateur
 */
async function fetchExtrafieldLabels(apiUrl, headers) {
    const labels = {};
    try {
        const response = await fetchDoli(`${apiUrl}/setup/extrafields`, { headers });
        if (!response.ok) return labels;

        const extrafields = await response.json();
        let field = null;
        if (Array.isArray(extrafields)) {
            field = extrafields.find(f => f.name === 'opporigin' || f.name === 'origine_opportunite' || f.name === 'origine');
        } else {
            const projectFields = extrafields.project || extrafields.projet || extrafields;
            field = projectFields.options_opporigin || projectFields.opporigin || projectFields.origine_opportunite || projectFields.options_origine_opportunite;
        }

        if (field && typeof field.param === 'string') {
            field.param.split(/\r?\n/).forEach(line => {
                const [key, ...rest] = line.split(',');
                if (rest.length > 0) labels[key.trim()] = rest.join(',').trim();
            });
        } else if (field && field.param) {
            // Un attribut lié à un dictionnaire n'a pas de choix : {"c_input_reason:code:rowid": null}
            Object.entries(field.param.options || field.param).forEach(([key, label]) => {
                if (label) labels[key] = label;
            });
        }
    } catch (e) { console.warn('Erreur fetch extrafields', e); }
    return labels;
}

/**
 * Lit les origines connues de ce Dolibarr : les choix propres à l'attribut supplémentaire, sinon le dictionnaire.
 * @param {string} apiUrl - URL de l'API Dolibarr
 * @param {string} token - Clé API Dolibarr
 * @param {string} [entity=''] - Entité MultiCompany éventuelle
 * @returns {Promise<Object<string, string>>} Libellés par identifiant, vide si l'utilisateur n'a accès à aucun des deux
 */
export async function fetchOriginLabels(apiUrl, token, entity = '') {
    const headers = { 'DOLAPIKEY': token, 'Accept': 'application/json' };
    if (entity && String(entity).trim() !== '') headers['DOLAPIENTITY'] = String(entity).trim();

    const [extrafieldLabels, dictionaryLabels] = await Promise.all([
        fetchExtrafieldLabels(apiUrl, headers),
        fetchDictionaryLabels(apiUrl, headers)
    ]);
    return Object.keys(extrafieldLabels).length > 0 ? extrafieldLabels : dictionaryLabels;
}

/**
 * Rassemble les libellés d'origine à afficher : le dictionnaire du profil passe avant Dolibarr, et Dolibarr avant les origines standard.
 * @param {string} apiUrl - URL de l'API Dolibarr
 * @param {string} token - Clé API Dolibarr
 * @param {string} [entity=''] - Entité MultiCompany éventuelle
 * @param {string} [dictMap=''] - Dictionnaire saisi dans le profil
 * @returns {Promise<Object<string, string>>} Libellés par identifiant
 */
export async function loadOriginLabels(apiUrl, token, entity = '', dictMap = '') {
    return {
        ...getStandardOriginLabels(),
        ...await fetchOriginLabels(apiUrl, token, entity),
        ...parseOriginMap(dropObsoleteOriginLines(dictMap))
    };
}
