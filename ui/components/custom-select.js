/** Nombre de caractères à partir duquel la recherche serveur (onSearch) est lancée. */
const MIN_SEARCH_LENGTH = 2;

/**
 * Met un texte en forme pour la comparaison : minuscules, sans accents, apostrophe droite.
 * @param {string} text - Texte à normaliser
 * @returns {string} Texte normalisé
 */
function normalizeForSearch(text) {
    return String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\u2018\u2019]/g, "'").toLowerCase();
}

export class CustomSelect {
    /**
     * @param {HTMLSelectElement} selectElement
     * @param {object} [options]
     * @param {function(string): Promise<void>} [options.onSearch] - Async callback appelé quand l'utilisateur tape.
     *        Reçoit la chaîne de recherche et ajoute au <select> les options trouvées sur le serveur.
     *        Le filtre local s'applique dans tous les cas, avant et après la réponse du serveur.
     */
    constructor(selectElement, options = {}) {
        this.selectElement = selectElement;
        this.container = selectElement.parentElement;
        this.onSearch = options.onSearch || null;
        this._searchDebounce = null;

        this.wrapper = null;
        this.trigger = null;
        this.optionsContainer = null;
        this.searchInput = null;
        this.optionsList = null;

        this.init();
    }

    init() {
        if (!this.container.classList.contains('searchable-select-container')) return;

        // Remove existing wrapper if re-initializing
        const existingWrapper = this.container.querySelector('.custom-select-wrapper');
        if (existingWrapper) {
            this.container.removeChild(existingWrapper);
        }

        this.selectElement.classList.add('hidden');

        this.wrapper = document.createElement('div');
        this.wrapper.className = 'custom-select-wrapper';

        this.trigger = document.createElement('div');
        this.trigger.className = 'custom-select-trigger';

        const selectedOption = this.selectElement.options[this.selectElement.selectedIndex] || this.selectElement.options[0];
        let triggerText = selectedOption ? selectedOption.textContent : '-- Sélectionnez --';

        this.trigger.innerHTML = `<span></span>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9"></polyline></svg>`;
        this.trigger.querySelector('span').textContent = triggerText;

        this.optionsContainer = document.createElement('div');
        this.optionsContainer.className = 'custom-options-container';

        const searchBox = document.createElement('div');
        searchBox.className = 'custom-search-box';
        this.searchInput = document.createElement('input');
        this.searchInput.type = 'text';
        this.searchInput.id = 'search_' + this.selectElement.id;
        this.searchInput.name = 'search_' + this.selectElement.id;
        this.searchInput.placeholder = (typeof chrome !== 'undefined' && chrome.i18n && chrome.i18n.getMessage)
            ? (chrome.i18n.getMessage('popup_jsph_134') || 'Rechercher...')
            : 'Rechercher...';
        searchBox.appendChild(this.searchInput);

        this.optionsList = document.createElement('div');
        this.optionsList.className = 'custom-options';

        this.optionsContainer.appendChild(searchBox);
        this.optionsContainer.appendChild(this.optionsList);

        this.wrapper.appendChild(this.trigger);
        this.wrapper.appendChild(this.optionsContainer);
        this.container.appendChild(this.wrapper);

        this.renderOptions();
        this.bindEvents();
    }

    /**
     * Affiche les options du <select> qui contiennent le filtre.
     * @param {string} [filter=''] - Texte saisi
     * @returns {number} Nombre d'options affichées
     */
    renderOptions(filter = '') {
        this.optionsList.innerHTML = '';
        const normalizedFilter = normalizeForSearch(filter.trim());
        let matchCount = 0;

        Array.from(this.selectElement.options).forEach((option, index) => {
            const text = option.textContent;
            const searchContext = normalizeForSearch(text + ' ' + (option.dataset.search || ''));

            if (!searchContext.includes(normalizedFilter)) return;

            const customOption = document.createElement('div');
            customOption.className = 'custom-option';
            if (option.disabled) customOption.classList.add('disabled');
            if (option.selected) customOption.classList.add('selected');
            customOption.textContent = text;
            customOption.dataset.value = option.value;
            customOption.dataset.index = index;

            customOption.addEventListener('click', (e) => {
                if (option.disabled) return;
                e.stopPropagation();
                this.selectOption(option.value, customOption);
            });

            this.optionsList.appendChild(customOption);
            matchCount++;
        });

        if (matchCount === 0) {
            const noMatch = document.createElement('div');
            noMatch.className = 'custom-option disabled';
            noMatch.textContent = (typeof chrome !== 'undefined' && chrome.i18n && chrome.i18n.getMessage)
                ? (chrome.i18n.getMessage('popup_js_110') || 'Aucun résultat')
                : 'Aucun résultat';
            this.optionsList.appendChild(noMatch);
        }

        return matchCount;
    }

    showLoading() {
        this.optionsList.innerHTML = '<div class="custom-option disabled" style="color:#94a3b8;font-style:italic;">Recherche en cours...</div>';
    }

    selectOption(value, optionElement) {
        this.selectElement.value = value;
        this.selectElement.dispatchEvent(new Event('change'));
        this.trigger.querySelector('span').textContent = optionElement.textContent;

        const allOptions = this.optionsList.querySelectorAll('.custom-option');
        allOptions.forEach(opt => opt.classList.remove('selected'));
        optionElement.classList.add('selected');

        this.close();
    }

    bindEvents() {
        this.trigger.addEventListener('click', () => {
            this.wrapper.classList.toggle('open');
            this.trigger.classList.toggle('open');
            if (this.wrapper.classList.contains('open')) {
                this.searchInput.value = '';
                this.renderOptions();
                setTimeout(() => this.searchInput.focus(), 100);
            }
        });

        this.searchInput.addEventListener('input', (e) => {
            const query = e.target.value;

            clearTimeout(this._searchDebounce);
            const matchCount = this.renderOptions(query);

            // Recherche serveur en complément : debounce 400ms
            if (this.onSearch && query.trim().length >= MIN_SEARCH_LENGTH) {
                if (matchCount === 0) this.showLoading();
                this._searchDebounce = setTimeout(async () => {
                    let failed = false;
                    try {
                        await this.onSearch(query.trim());
                    } catch (err) {
                        console.warn('Recherche serveur en échec :', err);
                        failed = true;
                    }
                    // Une saisie plus récente a pris le relais
                    if (this.searchInput.value !== query) return;

                    if (this.renderOptions(query) === 0 && failed) {
                        this.optionsList.innerHTML = '<div class="custom-option disabled" style="color:#e74c3c;">Erreur de recherche</div>';
                    }
                }, 400);
            }
        });

        document.addEventListener('click', (e) => {
            if (!this.wrapper.contains(e.target)) {
                this.close();
            }
        });
    }

    close() {
        this.wrapper.classList.remove('open');
        this.trigger.classList.remove('open');
    }

    /**
     * Reprend les options du <select> modifié ailleurs, sans reconstruire le composant : la liste reste ouverte et la saisie est gardée.
     */
    update() {
        if (!this.wrapper) {
            this.init();
            return;
        }

        const selectedOption = this.selectElement.options[this.selectElement.selectedIndex] || this.selectElement.options[0];
        if (selectedOption) this.trigger.querySelector('span').textContent = selectedOption.textContent;

        this.renderOptions(this.wrapper.classList.contains('open') ? this.searchInput.value : '');
    }
}
