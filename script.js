window.addEventListener("DOMContentLoaded", () => {
    let textarea = document.getElementById("user-input");
    let button = document.getElementById("send");
    let chat = document.getElementById("chat-box");
    const welcomePanel = document.getElementById("welcome-panel");
    const statusText = document.getElementById("status-text");
    const clearButton = document.getElementById("clear-chat");
    const resetButton = document.getElementById("reset-status");
    const saveMemoryButton = document.getElementById("save-memory");
    const openHistoryButton = document.getElementById("open-history");
    const drawerOpenButton = document.getElementById("open-drawer");
    const drawerCloseButton = document.getElementById("drawer-close");
    const historyCloseButton = document.getElementById("history-close");
    const drawerOverlay = document.getElementById("drawer-overlay");
    const historyPanelOverlay = document.getElementById("history-panel-overlay");
    const drawer = document.getElementById("drawer");
    const historyPanel = document.getElementById("history-panel");
    const historyPanelContent = document.getElementById("history-panel-content");
    const navbarFace = document.getElementById("navbar-face");
    const miniFace = document.querySelector(".mini-face");
    const appHeader = document.querySelector(".app-header");
    const miniNavbar = document.getElementById("mini-navbar");
    const miniStatusText = document.getElementById("mini-status-text");
    const miniDrawerOpenButton = document.getElementById("mini-open-drawer");
    const typingHint = document.getElementById("typing-hint");
    let recordBtn = document.getElementById("dictation-btn");
    let imageBtn = document.getElementById("image-btn");
    let imageInput = document.getElementById("image-input");
    let isPrivateSession = false;
    let _backupContext = null;
    let lastInputWasVoice = false;
    let hiddenVoiceTranscript = null;
    const preferencesStorageKey = 'ameera_ui_preferences';
    const modelPreferenceVersion = 2;
    const availableModels = ['llama3.2:1b'];
    const defaultPreferences = {
        theme: 'light',
        density: 'comfortable',
        defaultModel: 'llama3.2:1b',
        voiceEnabled: true,
        handsFreeEnabled: true,
        speechOutputEnabled: true,
        historyEnabled: true,
        promptShortcutsEnabled: true,
        commandsEnabled: true,
        imageUploadsEnabled: true,
        documentUploadsEnabled: true,
        privateChatEnabled: true
    };
    const loadPreferences = () => {
        try {
            const value = JSON.parse(localStorage.getItem(preferencesStorageKey) || '{}');
            const saved = value && typeof value === 'object' ? value : {};
            const modelPreferenceWasMigrated = saved.modelPreferenceVersion === modelPreferenceVersion;
            const defaultModel = modelPreferenceWasMigrated && availableModels.includes(saved.defaultModel)
                ? saved.defaultModel
                : defaultPreferences.defaultModel;
            if (!modelPreferenceWasMigrated) {
                try {
                    localStorage.setItem(preferencesStorageKey, JSON.stringify({
                        ...saved,
                        defaultModel,
                        modelPreferenceVersion
                    }));
                } catch (error) {
                    console.warn('Could not update the saved model preference', error);
                }
            }
            return {
                ...defaultPreferences,
                theme: saved.theme === 'dark' ? 'dark' : 'light',
                density: saved.density === 'compact' ? 'compact' : 'comfortable',
                defaultModel,
                voiceEnabled: saved.voiceEnabled !== false,
                handsFreeEnabled: saved.handsFreeEnabled !== false,
                speechOutputEnabled: saved.speechOutputEnabled !== false,
                historyEnabled: saved.historyEnabled !== false,
                promptShortcutsEnabled: saved.promptShortcutsEnabled !== false,
                commandsEnabled: saved.commandsEnabled !== false,
                imageUploadsEnabled: saved.imageUploadsEnabled !== false,
                documentUploadsEnabled: saved.documentUploadsEnabled !== false,
                privateChatEnabled: saved.privateChatEnabled !== false
            };
        } catch (error) {
            console.warn('Could not load AMEERA settings', error);
            return { ...defaultPreferences };
        }
    };
    let preferences = loadPreferences();

    const defaultBackend = "/chat";
    const queryBackend = new URLSearchParams(window.location.search).get("backend");
    const backendUrl = queryBackend || defaultBackend;
    const backendBaseUrl = new URL(backendUrl, window.location.href);
    const backendApiPrefix = backendBaseUrl.pathname.replace(/\/chat\/?$/, '');
    const getApiUrl = (route) => {
        const url = new URL(backendBaseUrl);
        url.pathname = `${backendApiPrefix}/${route}`;
        return url.toString();
    };
    const storageKey = 'ameera_chat_history';
    const conversationsStorageKey = 'ameera_conversations';
    const conversationSearch = document.getElementById('conversation-search');
    const newChatButton = document.getElementById('new-chat');
    const attachmentInput = document.getElementById('attachment-input');
    const folderInput = document.getElementById('folder-input');
    const attachmentList = document.getElementById('attachment-list');
    const attachmentMenuButton = document.getElementById('attachment-menu-button');
    const attachmentMenu = document.getElementById('attachment-menu');
    const addFilesButton = document.getElementById('add-files-button');
    const addFolderButton = document.getElementById('add-folder-button');
    const modelSelect = document.getElementById('model-select');
    const voiceModeButton = document.getElementById('voice-mode');
    const voiceModeOverlay = document.getElementById('voice-mode-overlay');
    const voiceModeStatus = document.getElementById('voice-mode-status');
    const voiceModeTranscript = document.getElementById('voice-mode-transcript');
    const voiceModeCloseButton = document.getElementById('voice-mode-close');
    const voiceModeEndButton = document.getElementById('voice-mode-end');
    let handsFreeMode = false;
    let voiceModeSession = false;
    let handsFreeAwaitingPlayback = false;
    let handsFreeRequestPending = false;
    let privateConversationId = null;
    let restartHandsFreeRecognition = null;
    let stopHandsFreeListening = null;
    let stopVoiceCapture = null;
    let voiceModeAudio = null;
    let selectedAttachments = [];
    const createConversationId = () => window.crypto?.randomUUID
        ? window.crypto.randomUUID()
        : `chat-${Date.now()}-${Math.random().toString(36).slice(2)}`;

    const loadConversations = () => {
        try {
            const stored = JSON.parse(localStorage.getItem(conversationsStorageKey) || 'null');
            if (Array.isArray(stored)) {
                return stored
                    .filter(item => item && typeof item.id === 'string' && Array.isArray(item.messages))
                    .map(item => ({
                        id: item.id,
                        title: typeof item.title === 'string' ? item.title : 'New chat',
                        createdAt: typeof item.createdAt === 'string' ? item.createdAt : item.updatedAt || new Date().toISOString(),
                        updatedAt: item.updatedAt || new Date().toISOString(),
                        messages: item.messages.filter(message => message && typeof message.content === 'string' && message.role)
                    }));
            }
            const legacy = JSON.parse(localStorage.getItem(storageKey) || '[]');
            if (!Array.isArray(legacy) || !legacy.length) return [];
            return [{
                id: createConversationId(),
                title: 'Imported conversation',
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
                messages: legacy.filter(item => item && item.content && item.role)
            }];
        } catch (error) {
            console.warn('Failed to load conversations', error);
            return [];
        }
    };

    let conversations = loadConversations();
    const savedActiveConversationId = localStorage.getItem('ameera_active_conversation_id');
    let activeConversationId = conversations.some(item => item.id === savedActiveConversationId)
        ? savedActiveConversationId
        : conversations[0]?.id || createConversationId();
    if (!conversations.some(item => item.id === activeConversationId)) {
        const now = new Date().toISOString();
        conversations.unshift({
            id: activeConversationId,
            title: 'New chat',
            createdAt: now,
            updatedAt: now,
            messages: []
        });
    }

    let conversationWriteQueue = Promise.resolve();
    let conversationStorageReady = false;
    let conversationPersistenceError = false;
    const conversationEditsDuringSync = new Set();
    const enqueueConversationOperation = (operation) => {
        conversationWriteQueue = conversationWriteQueue.catch(() => {}).then(operation);
        return conversationWriteQueue;
    };

    const saveConversations = (syncServer = true, conversationId = activeConversationId) => {
        conversations.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
        localStorage.setItem(conversationsStorageKey, JSON.stringify(conversations));
        localStorage.setItem('ameera_active_conversation_id', activeConversationId);
        if (syncServer && conversationId) {
            if (conversationStorageReady) {
                const conversation = conversations.find(item => item.id === conversationId);
                if (conversation) return persistConversationToServer(conversation);
            } else {
                conversationEditsDuringSync.add(conversationId);
            }
        }
        return Promise.resolve();
    };

    const deleteConversationOnServer = (conversationId) => enqueueConversationOperation(async () => {
        const response = await fetch(getApiUrl(`conversations/${encodeURIComponent(conversationId)}`), {
            method: 'DELETE'
        });
        if (!response.ok) {
            const data = await response.json().catch(() => ({}));
            throw new Error(data.message || `HTTP ${response.status}`);
        }
    });

    const setStatus = (text) => {
        statusText.textContent = text;
        if (miniStatusText) miniStatusText.textContent = text;
    };

    const setReadyStatus = (text = 'Ready to chat') => {
        setStatus(conversationPersistenceError ? 'Local chat saved; SQL backup failed' : text);
    };

    const persistConversationToServer = (conversation) => {
        const snapshot = {
            id: conversation.id,
            title: conversation.title,
            createdAt: conversation.createdAt,
            updatedAt: conversation.updatedAt,
            messages: conversation.messages.map(message => ({
                role: message.role,
                content: message.content,
                timestamp: message.timestamp,
                voiceOnly: message.voiceOnly === true
            }))
        };
        return enqueueConversationOperation(async () => {
            const response = await fetch(getApiUrl(`conversations/${encodeURIComponent(snapshot.id)}`), {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(snapshot)
            });
            if (!response.ok) {
                const data = await response.json().catch(() => ({}));
                throw new Error(data.message || `HTTP ${response.status}`);
            }
            conversationPersistenceError = false;
        }).catch(error => {
            conversationPersistenceError = true;
            console.error('Could not save chat to SQL memory', error);
            setStatus('Local chat saved; SQL backup failed');
        });
    };

    const initializeConversationStorage = async () => {
        const normalize = item => {
            if (!item || typeof item.id !== 'string' || !Array.isArray(item.messages)) return null;
            const updatedAt = typeof item.updatedAt === 'string' ? item.updatedAt : new Date().toISOString();
            return {
                id: item.id,
                title: typeof item.title === 'string' ? item.title : 'New chat',
                createdAt: typeof item.createdAt === 'string' ? item.createdAt : updatedAt,
                updatedAt,
                messages: item.messages
                    .filter(message => message && typeof message.content === 'string' && ['user', 'assistant', 'ai'].includes(message.role))
                    .map(message => ({
                        role: message.role === 'user' ? 'user' : 'ai',
                        content: message.content,
                        timestamp: typeof message.timestamp === 'string' ? message.timestamp : updatedAt,
                        voiceOnly: message.voiceOnly === true
                    }))
            };
        };

        try {
            const response = await fetch(getApiUrl('conversations'));
            if (!response.ok) {
                const data = await response.json().catch(() => ({}));
                throw new Error(data.message || `HTTP ${response.status}`);
            }
            const data = await response.json();
            if (!Array.isArray(data.conversations)) {
                throw new Error('The server returned an invalid chat-history list.');
            }
            const savedOnServer = data.conversations.map(normalize).filter(Boolean);
            const localAtSync = conversations.map(normalize).filter(Boolean);
            const editedDuringSync = new Set(conversationEditsDuringSync);
            const serverById = new Map(savedOnServer.map(item => [item.id, item]));
            const merged = new Map(serverById);
            const uploadAfterSync = [];

            localAtSync.forEach(local => {
                const remote = serverById.get(local.id);
                const localIsNewer = !remote
                    || editedDuringSync.has(local.id)
                    || (Date.parse(local.updatedAt) || 0) > (Date.parse(remote.updatedAt) || 0)
                    || (local.messages.length > 0 && remote.messages.length === 0);
                if (localIsNewer) {
                    merged.set(local.id, local);
                    uploadAfterSync.push(local);
                }
            });

            conversations = Array.from(merged.values())
                .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
            const selectedId = conversations.some(item => item.id === activeConversationId)
                ? activeConversationId
                : conversations.some(item => item.id === savedActiveConversationId)
                    ? savedActiveConversationId
                    : conversations[0]?.id;
            activeConversationId = selectedId || createConversationId();
            if (!conversations.some(item => item.id === activeConversationId)) {
                const now = new Date().toISOString();
                conversations.unshift({
                    id: activeConversationId,
                    title: 'New chat',
                    createdAt: now,
                    updatedAt: now,
                    messages: []
                });
                uploadAfterSync.push(conversations[0]);
            }

            conversationStorageReady = true;
            conversationEditsDuringSync.clear();
            saveConversations(false);
            if (!button.disabled) renderActiveConversation();
            buildHistoryPanel();
            uploadAfterSync.forEach(persistConversationToServer);
        } catch (error) {
            console.error('Could not load SQL chat history', error);
            conversationStorageReady = true;
            const localChats = [...conversations];
            conversationEditsDuringSync.clear();
            setStatus('SQL chat history unavailable; using local chats');
            localChats.forEach(persistConversationToServer);
        }
    };

    const highlightMessage = (item) => {
        if (!item) return;
        item.scrollIntoView({ behavior: 'smooth', block: 'center' });
        item.classList.add('history-highlight');
        setTimeout(() => item.classList.remove('history-highlight'), 1500);
    };

    const getChatHistoryEntries = () => {
        const visibleEntries = Array.from(chat.querySelectorAll('.message'))
            .map((item) => ({
                role: item.classList.contains('user') ? 'user' : 'assistant',
                content: item.children[1] ? item.children[1].textContent : '',
                timestamp: item.dataset.timestamp || new Date().toISOString()
            }))
            .filter((entry) => entry.content !== 'Hello, I am AMEERA. Ask me anything.');
        const current = isPrivateSession
            ? null
            : conversations.find(item => item.id === activeConversationId);
        const voiceEntries = (current?.messages || [])
            .filter(entry => entry.voiceOnly === true)
            .map(entry => ({
                role: entry.role === 'user' ? 'user' : 'assistant',
                content: entry.content,
                timestamp: entry.timestamp
            }));
        return [...visibleEntries, ...voiceEntries]
            .sort((left, right) => new Date(left.timestamp) - new Date(right.timestamp));
    };

    const getChatHistoryText = () => {
        return getChatHistoryEntries().map((entry) => `${entry.role.toUpperCase()}: ${entry.content}`).join('\n');
    };

    const forgetChatLocally = () => {
        if (!chat) return;
        chat.innerHTML = "";
        if (welcomePanel) chat.appendChild(welcomePanel);
        const current = conversations.find(item => item.id === activeConversationId);
        if (current) {
            current.messages = [];
            current.title = 'New chat';
            current.updatedAt = new Date().toISOString();
        }
        const savePromise = saveConversations();
        setStatus("Chat deleted");
        buildHistoryPanel();
        return savePromise;
    };

    const deleteChatMessage = (item) => {
        if (!item) return;

        const removePair = (message) => {
            if (!message) return;
            const isUser = message.classList.contains('user');
            const isAI = message.classList.contains('ai');

            if (isUser && message.nextElementSibling && message.nextElementSibling.classList.contains('ai')) {
                message.nextElementSibling.remove();
            } else if (isAI && message.previousElementSibling && message.previousElementSibling.classList.contains('user')) {
                message.previousElementSibling.remove();
            }
            message.remove();
        };

        removePair(item);
        if (!chat.querySelector('.message') && welcomePanel) {
            chat.appendChild(welcomePanel);
        }
        persistChatHistory();
        buildHistoryPanel();
    };

    const saveChatHistory = () => {
        if (!chat) return;
        if (isPrivateSession) return; // do not save ephemeral private sessions
        const visibleEntries = Array.from(chat.querySelectorAll('.message')).map(item => ({
            role: item.classList.contains('user') ? 'user' : 'ai',
            content: item.children[1] ? item.children[1].textContent : '',
            timestamp: item.dataset.timestamp || new Date().toISOString()
        }));
        const current = conversations.find(item => item.id === activeConversationId);
        if (!current) return;
        const voiceEntries = current.messages.filter(entry => entry.voiceOnly === true);
        const entries = [...visibleEntries, ...voiceEntries]
            .sort((left, right) => new Date(left.timestamp) - new Date(right.timestamp));
        current.messages = entries;
        current.updatedAt = new Date().toISOString();
        const firstUserMessage = entries.find(entry => entry.role === 'user' && entry.voiceOnly !== true)?.content;
        if (firstUserMessage && current.title === 'New chat') {
            current.title = firstUserMessage.slice(0, 48);
        }
        return saveConversations();
    };

    const recordVoiceOnlyMessage = (role, content) => {
        if (isPrivateSession || !content) return;
        const current = conversations.find(item => item.id === activeConversationId);
        if (!current) return;
        const timestamp = new Date().toISOString();
        current.messages.push({
            role: role === 'user' ? 'user' : 'ai',
            content,
            timestamp,
            voiceOnly: true
        });
        current.updatedAt = timestamp;
        if (role === 'user' && current.title === 'New chat') {
            current.title = 'Voice conversation';
        }
        saveConversations();
        buildHistoryPanel();
    };

    const loadChatHistory = () => {
        try {
            const stored = localStorage.getItem(storageKey);
            if (!stored) return;
            const entries = JSON.parse(stored);
            if (!Array.isArray(entries)) return;
            const current = conversations.find(item => item.id === activeConversationId);
            if (current) current.messages = entries;
            entries.forEach(entry => entry && entry.content && entry.role && addMessage(entry.content, entry.role, false, entry.timestamp));
            chat.scrollTop = chat.scrollHeight;
        } catch (err) {
            console.warn('Failed to load chat history', err);
        }
    };

    const persistChatHistory = () => {
        return saveChatHistory();
    };

    // Private chat helpers
    const openPrivateChat = () => {
        if (handsFreeMode) stopHandsFreeListening?.();
        else stopVoiceCapture?.();
        const overlay = document.getElementById('private-chat-overlay');
        const panel = document.getElementById('private-chat');
        if (!overlay || !panel) return;
        // backup main context
        _backupContext = { textarea, button, chat, imageInput, recordBtn, imageBtn };

        // wire private elements as active context
        const pTextarea = document.getElementById('private-user-input');
        const pChat = document.getElementById('private-chat-box');
        const pSend = document.getElementById('private-send');
        const pImageInput = document.getElementById('private-image-input');
        const pImageBtn = document.getElementById('private-image-btn');
        const pRecord = document.getElementById('private-record-btn');

        textarea = pTextarea;
        chat = pChat;
        button = pSend;
        imageInput = pImageInput;
        imageBtn = pImageBtn;
        recordBtn = pRecord;

        isPrivateSession = true;
        privateConversationId = createConversationId();
        overlay.classList.add('active');
        panel.classList.add('active');
        // attach handlers
        pSend.addEventListener('click', sendMessage);
        pTextarea.addEventListener('keydown', privateKeydownHandler);
        pImageBtn.addEventListener('click', () => pImageInput.click());
        pImageInput.addEventListener('change', () => addMessage('[Image attached]', 'user', false));
        pTextarea.focus();
    };

    const closePrivateChat = () => {
        const overlay = document.getElementById('private-chat-overlay');
        const panel = document.getElementById('private-chat');
        if (!overlay || !panel) return;
        // remove any event listeners and clear private chat
        const pSend = document.getElementById('private-send');
        const pTextarea = document.getElementById('private-user-input');
        const pImageBtn = document.getElementById('private-image-btn');
        const pImageInput = document.getElementById('private-image-input');
        pSend.removeEventListener('click', sendMessage);
        pTextarea.removeEventListener('keydown', privateKeydownHandler);
        pImageBtn.replaceWith(pImageBtn.cloneNode(true));
        pImageInput.value = null;

        // clear ephemeral messages
        const pChat = document.getElementById('private-chat-box');
        if (pChat) pChat.innerHTML = '';

        // restore main context
        if (_backupContext) {
            textarea = _backupContext.textarea;
            button = _backupContext.button;
            chat = _backupContext.chat;
            imageInput = _backupContext.imageInput;
            recordBtn = _backupContext.recordBtn;
            imageBtn = _backupContext.imageBtn;
            _backupContext = null;
        }

        isPrivateSession = false;
        privateConversationId = null;
        overlay.classList.remove('active');
        panel.classList.remove('active');
    };

    const privateKeydownHandler = (event) => {
        if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            sendMessage();
        }
    };

    const buildHistoryPanel = () => {
        if (!historyPanelContent) return;
        historyPanelContent.innerHTML = '';
        const query = conversationSearch?.value.trim().toLowerCase() || '';
        const items = conversations
            .filter(item => !query || `${item.title} ${item.messages.map(message => message.content).join(' ')}`.toLowerCase().includes(query))
            .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
        if (!items.length) {
            const empty = document.createElement('p');
            empty.className = 'history-empty';
            empty.textContent = query ? 'No matching conversations.' : 'No conversations yet.';
            historyPanelContent.appendChild(empty);
            return;
        }

        items.forEach(conversation => {
            const entry = document.createElement('div');
            entry.className = `history-entry${conversation.id === activeConversationId ? ' active' : ''}`;

            const info = document.createElement('div');
            info.className = 'history-entry-info';
            const title = document.createElement('span');
            title.className = 'history-entry-label';
            title.textContent = conversation.title || 'New chat';
            const preview = document.createElement('span');
            preview.className = 'history-entry-text';
            const lastVisibleMessage = [...conversation.messages].reverse().find(message => message.voiceOnly !== true);
            preview.textContent = lastVisibleMessage?.content
                || (conversation.messages.some(message => message.voiceOnly === true) ? 'Voice conversation' : 'No messages yet');
            info.append(title, preview);
            entry.appendChild(info);

            const actions = document.createElement('div');
            actions.className = 'history-entry-actions';
            const renameButton = document.createElement('button');
            renameButton.type = 'button';
            renameButton.className = 'history-action-btn';
            renameButton.textContent = 'Rename';
            renameButton.addEventListener('click', event => {
                event.stopPropagation();
                const nextTitle = window.prompt('Rename conversation', conversation.title || 'New chat');
                if (!nextTitle?.trim()) return;
                conversation.title = nextTitle.trim().slice(0, 80);
                saveConversations(true, conversation.id);
                buildHistoryPanel();
            });
            const deleteButton = document.createElement('button');
            deleteButton.type = 'button';
            deleteButton.className = 'history-action-btn delete';
            deleteButton.textContent = 'Delete';
            deleteButton.addEventListener('click', async event => {
                event.stopPropagation();
                try {
                    await deleteConversationOnServer(conversation.id);
                } catch (error) {
                    console.warn('Could not clear server conversation history', error);
                    setStatus('Could not delete the SQL-saved chat');
                }
                conversations = conversations.filter(item => item.id !== conversation.id);
                if (activeConversationId === conversation.id) {
                    activeConversationId = createConversationId();
                    const now = new Date().toISOString();
                    conversations.unshift({
                        id: activeConversationId,
                        title: 'New chat',
                        createdAt: now,
                        updatedAt: now,
                        messages: []
                    });
                    renderActiveConversation();
                }
                saveConversations();
                buildHistoryPanel();
            });
            actions.append(renameButton, deleteButton);
            entry.appendChild(actions);
            entry.addEventListener('click', event => {
                if (event.target.closest('button')) return;
                switchConversation(conversation.id);
                closeHistoryPanel();
            });
            historyPanelContent.appendChild(entry);
        });
    };

    const renderActiveConversation = () => {
        const current = conversations.find(item => item.id === activeConversationId);
        if (!current) return;
        chat.innerHTML = '';
        const visibleMessages = current.messages.filter(entry => entry.voiceOnly !== true);
        if (!visibleMessages.length && welcomePanel) {
            chat.appendChild(welcomePanel);
            return;
        }
        visibleMessages.forEach(entry => {
            if (entry?.content && entry.role) {
                addMessage(entry.content, entry.role === 'user' ? 'user' : 'ai', false, entry.timestamp);
            }
        });
        chat.scrollTop = chat.scrollHeight;
    };

    const switchConversation = (conversationId) => {
        if (conversationId === activeConversationId) return;
        saveChatHistory();
        activeConversationId = conversationId;
        if (modelSelect) modelSelect.value = preferences.defaultModel;
        saveConversations();
        renderActiveConversation();
        buildHistoryPanel();
    };

    const startNewConversation = () => {
        saveChatHistory();
        const now = new Date().toISOString();
        const conversation = {
            id: createConversationId(),
            title: 'New chat',
            createdAt: now,
            updatedAt: now,
            messages: []
        };
        conversations.unshift(conversation);
        activeConversationId = conversation.id;
        saveConversations();
        renderActiveConversation();
        closeHistoryPanel();
        textarea.focus();
    };

    const updateNavbarState = () => {
        const scrollThreshold = 90;
        if (chat.scrollTop > scrollThreshold) {
            if (appHeader) appHeader.classList.add('collapsed');
            if (miniNavbar) miniNavbar.classList.add('visible');
        } else {
            if (appHeader) appHeader.classList.remove('collapsed');
            if (miniNavbar) miniNavbar.classList.remove('visible');
        }
    };

    const setThinking = (active) => {
        if (!navbarFace && !miniFace) return;
        if (active) {
            // disable send button while AMEERA is thinking
            if (button) {
                button.disabled = true;
                button.classList.add('disabled');
            }
            // ensure hands are visible when thinking starts
            [navbarFace, miniFace].forEach(face => {
                if (!face) return;
                const hands = face.querySelector('.hands');
                if (hands) hands.classList.remove('hidden');
                face.classList.remove('vanish');
                face.classList.add('thinking');
            });
            // clear transient persona while thinking
            setPersona('idle');
        } else {
            // re-enable send button when done thinking
            if (button) {
                button.disabled = false;
                button.classList.remove('disabled');
            }
            [navbarFace, miniFace].forEach(face => {
                if (!face) return;
                face.classList.remove('thinking', 'typing');
            });
        }
    };

    const setPersona = (state) => {
        [navbarFace, miniFace].forEach(face => {
            if (!face) return;
            ['listening','confident','idle'].forEach(s => face.classList.remove(s));
            if (!state || state === 'idle') return;
            face.classList.add(state);
        });
    };

    const winkFace = () => {
        [navbarFace, miniFace].forEach(face => {
            if (!face) return;
            // stop typing animation and vanish hands/keyboard like dust when AMEERA responds
            face.classList.remove('typing', 'thinking');
            face.classList.add('vanish');

            // keep the wink visual while dust animation happens
            face.classList.add('winking');
        });

        // briefly show confident persona when response is presented
        setPersona('confident');

        setTimeout(() => {
            [navbarFace, miniFace].forEach(face => {
                if (!face) return;
                face.classList.remove('winking');
            });
        }, 700);

        // after dust animation, hide elements so they don't block clicks
        setTimeout(() => {
            [navbarFace, miniFace].forEach(face => {
                if (!face) return;
                const hands = face.querySelector('.hands');
                if (hands) hands.classList.add('hidden');
                face.classList.remove('vanish');
            });
            // clear confident persona after response
            setTimeout(() => setPersona('idle'), 1100);
        }, 800);
    };

    const openDrawer = () => {
        drawer.classList.add("active");
        drawerOverlay.classList.add("active");
        loadSystemPrompt();
        loadProjectFileList();
    };

    const closeDrawer = () => {
        drawer.classList.remove("active");
        drawerOverlay.classList.remove("active");
    };

    const openHistoryPanel = () => {
        if (!historyPanel || !historyPanelOverlay) return;
        historyPanel.classList.add("active");
        historyPanelOverlay.classList.add("active");
        buildHistoryPanel();
        if (openHistoryButton) openHistoryButton.classList.add('glow');
    };

    const closeHistoryPanel = () => {
        if (!historyPanel || !historyPanelOverlay) return;
        historyPanel.classList.remove("active");
        historyPanelOverlay.classList.remove("active");
        if (openHistoryButton) openHistoryButton.classList.remove('glow');
    };

    const speakText = (text) => {
        if (!preferences.speechOutputEnabled || !window.speechSynthesis || !text) return Promise.resolve();
        return new Promise(resolve => {
            const utterance = new SpeechSynthesisUtterance(text);
            utterance.lang = 'en-US';
            utterance.onend = resolve;
            utterance.onerror = resolve;
            window.speechSynthesis.cancel();
            window.speechSynthesis.speak(utterance);
        });
    };

    const saveMemory = async () => {
        const latestMessage = textarea.value.trim();
        const payload = {
            action: 'save_memory',
            text: latestMessage || 'Save current memory state',
            timestamp: new Date().toISOString()
        };
        try {
            const response = await fetch(backendUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            if (!response.ok) {
                throw new Error('Failed to save memory');
            }
            setStatus('Memory saved');
        } catch (err) {
            console.error('Save memory failed', err);
            setStatus('Memory save failed');
        }
    };

    const saveChatFromHistoryPanel = async () => {
        const chatText = getChatHistoryText();
        if (!chatText) {
            setStatus('No chat to save');
            return;
        }

        const payload = {
            action: 'save_memory',
            text: chatText,
            timestamp: new Date().toISOString()
        };

        try {
            const response = await fetch(backendUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            if (!response.ok) {
                throw new Error('Failed to save chat');
            }
            setStatus('Chat saved');
            closeHistoryPanel();
        } catch (err) {
            console.error('Save chat failed', err);
            setStatus('Chat save failed');
        }
    };

    const deleteSavedMemory = async (chatText) => {
        if (!chatText) return;
        const payload = {
            action: 'delete_memory',
            text: chatText,
            timestamp: new Date().toISOString()
        };

        try {
            const response = await fetch(backendUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            if (!response.ok) {
                throw new Error('Failed to delete saved chat');
            }
            const data = await response.json();
            console.debug('Deleted saved memory count:', data.deleted);
        } catch (err) {
            console.error('Delete saved chat failed', err);
        }
    };

    const deleteChatFromHistoryPanel = async () => {
        const chatText = getChatHistoryText();
        if (chatText) {
            await deleteSavedMemory(chatText);
        }
        forgetChatLocally();
        closeHistoryPanel();
    };

    const autoResize = () => {
        textarea.style.height = "auto";
        textarea.style.height = `${Math.min(textarea.scrollHeight, 180)}px`;
    };

    const regenerateResponse = async (messageElement) => {
        const content = messageElement.children[1];
        if (!content) return;
        const regenerateUrl = getApiUrl('chat/regenerate');
        const response = await fetch(regenerateUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                conversation_id: activeConversationId,
                model: modelSelect?.value || 'auto',
                history: getChatHistoryEntries().slice(-6)
            })
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.message || `HTTP ${response.status}`);
        content.textContent = data.reply;
        await persistChatHistory();
        setReadyStatus(`Regenerated with ${data.model}`);
    };

    const showTypingHint = (show) => {
        if (!typingHint) return;
        if (show) {
            typingHint.classList.remove('hidden');
            typingHint.classList.add('show');
            if (navbarFace) {
                navbarFace.classList.add('typing-hint-active');
                // make the persona glow listening while typing
                setPersona('listening');
            }
        } else {
            typingHint.classList.remove('show');
            typingHint.classList.add('hidden');
            if (navbarFace) {
                navbarFace.classList.remove('typing-hint-active');
                setPersona('idle');
            }
        }
    };

    const createMessageElement = (text, type, timestamp) => {
        const div = document.createElement("div");
        div.className = `message ${type} animate`;

        const meta = document.createElement("div");
        meta.className = "message-meta";

        const label = document.createElement("span");
        label.textContent = type === "user" ? "You" : "AMEERA";
        const time = document.createElement("time");
        const now = timestamp ? new Date(timestamp) : new Date();
        time.textContent = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
        div.dataset.timestamp = now.toISOString();

        meta.appendChild(label);
        meta.appendChild(time);
        div.appendChild(meta);

        const content = document.createElement("div");
        content.textContent = text;
        div.appendChild(content);

        if (type !== 'user') {
            const actions = document.createElement('div');
            actions.className = 'message-actions';
            const copyButton = document.createElement('button');
            copyButton.type = 'button';
            copyButton.textContent = 'Copy';
            copyButton.addEventListener('click', async () => {
                try {
                    await navigator.clipboard.writeText(content.textContent || '');
                    setStatus('Response copied');
                } catch (error) {
                    console.error('Copy response failed', error);
                    setStatus('Could not copy response');
                }
            });
            actions.appendChild(copyButton);

            if (!isPrivateSession) {
                const regenerateButton = document.createElement('button');
                regenerateButton.type = 'button';
                regenerateButton.className = 'regenerate-action';
                regenerateButton.textContent = 'Regenerate';
                regenerateButton.addEventListener('click', async () => {
                    regenerateButton.disabled = true;
                    try {
                        await regenerateResponse(div);
                    } catch (error) {
                        console.error('Regenerate response failed', error);
                        setStatus(error.message || 'Could not regenerate response');
                    } finally {
                        regenerateButton.disabled = false;
                    }
                });
                actions.appendChild(regenerateButton);
            }

            ['👍', '👎'].forEach(value => {
                const feedbackButton = document.createElement('button');
                feedbackButton.type = 'button';
                feedbackButton.textContent = value;
                feedbackButton.setAttribute('aria-label', value === '👍' ? 'Good response' : 'Poor response');
                feedbackButton.addEventListener('click', () => {
                    actions.querySelectorAll('[aria-label="Good response"], [aria-label="Poor response"]')
                        .forEach(item => item.classList.remove('selected'));
                    feedbackButton.classList.add('selected');
                    setStatus(value === '👍' ? 'Thanks for the feedback' : 'Feedback noted');
                });
                actions.appendChild(feedbackButton);
            });
            div.appendChild(actions);
        }

        return div;
    };

    const addMessage = (text, type, persist = true, timestamp) => {
        if (type === "user" && welcomePanel && chat.contains(welcomePanel)) {
            welcomePanel.remove();
        }
        const messageEl = createMessageElement(text, type, timestamp);
        chat.appendChild(messageEl);
        updateRegenerateVisibility();
        chat.scrollTop = chat.scrollHeight;
        if (persist) {
            persistChatHistory();
        }
    };

    const updateRegenerateVisibility = () => {
        const assistantMessages = Array.from(chat.querySelectorAll('.message.ai'));
        const latestAssistant = assistantMessages[assistantMessages.length - 1];
        const canRegenerate = latestAssistant && chat.lastElementChild === latestAssistant;
        assistantMessages.forEach((message, index) => {
            const regenerateButton = message.querySelector('.regenerate-action');
            if (regenerateButton) regenerateButton.hidden = !canRegenerate || index !== assistantMessages.length - 1;
        });
    };

    const resetVoiceState = () => {
        hiddenVoiceTranscript = null;
        if (window._lastAudioBlob) window._lastAudioBlob = null;
        lastInputWasVoice = false;
    };

    sendMessage = async () => {
            // hide const sentyping hint as soon as sending starts
            showTypingHint(false);
            const text = textarea.value.trim();
            const hasImage = preferences.imageUploadsEnabled && imageInput?.files?.length > 0;
            const hasDocument = preferences.documentUploadsEnabled && !isPrivateSession && selectedAttachments.length > 0;
            const voiceCaptured = preferences.voiceEnabled && Boolean(window._lastAudioBlob || hiddenVoiceTranscript);
            const isVoiceMessage = lastInputWasVoice && voiceCaptured;
            const voiceOnlyTurn = voiceModeSession && isVoiceMessage;
            if (handsFreeMode && isVoiceMessage) handsFreeRequestPending = true;
            const deviceTime = new Date().toISOString();
            const deviceTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
            if (!text && !hasImage && !hasDocument && !isVoiceMessage) {
                if (!preferences.voiceEnabled) resetVoiceState();
                return;
            }

            if (voiceOnlyTurn) {
                recordVoiceOnlyMessage('user', hiddenVoiceTranscript || text);
                textarea.value = "";
                autoResize();
            } else if ((text || hasDocument) && !hiddenVoiceTranscript) {
                const attachmentLabel = hasDocument
                    ? `[Attached files: ${selectedAttachments.map(file => file.name).join(', ')}]`
                    : '';
                const visibleText = [text, attachmentLabel].filter(Boolean).join('\n');
                addMessage(visibleText, "user", !isPrivateSession);
                textarea.value = "";
                autoResize();
                textarea.focus();
            } else if (isVoiceMessage && !voiceOnlyTurn) {
                addMessage('[Voice message]', 'user', !isPrivateSession);
            }

            const loader = document.getElementById("chat-loader");
            button.disabled = true;
            button.setAttribute('aria-label', 'Sending message');
            button.title = 'Sending...';
            loader.classList.add("active");
            setStatus("Awaiting response...");
            if (voiceOnlyTurn && voiceModeStatus) {
                voiceModeStatus.textContent = 'AMEERA is thinking…';
                voiceModeOverlay?.classList.remove('listening', 'speaking');
                voiceModeOverlay?.classList.add('thinking');
            }
            setThinking(true);

            try {
                const commandText = text.toLowerCase().trim();

                const isCommand = preferences.commandsEnabled && (
                commandText === "open youtube" ||
                commandText === "open chart" ||
                commandText.startsWith("play ") ||
                commandText.startsWith("search youtube for "));

                if (isCommand && !hasImage && !hasDocument && !isVoiceMessage) {
                    console.log("SENDING COMMAND:", text)
                    const commandResponse = await fetch(
                        getApiUrl("command"),
                        {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json; charset=UTF-8"
                        },
                        body: JSON.stringify({
                            command: String(text).trim()
                        })
                      }
                    );

                    if (!commandResponse.ok) {
                        throw new Error(
                            `Command HTTP ${commandResponse.status}`
                        );
                    }

                    const commandData = await commandResponse.json();

                    console.log(
                        "AMEERA COMMAND RESPONSE:",
                        commandData
                    );

                    if (commandData.result === "SLEEP") {
                        addMessage(
                            "Command requires voice mode.",
                            "ai"
                        );
                    } else {
                        addMessage(
                            commandData.result || "Command excecuted.",
                            "ai"
                        );
                    }

                    if (!isPrivateSession) await persistChatHistory();
                    setReadyStatus();
                    setThinking(false);
                    button.disabled = false;
                    button.setAttribute('aria-label', 'Send message');
                    button.title = 'Send message';
                    loader.classList.remove("active");
                    winkFace();

                    return;
                }
                let response;


                const blobToDataURL = (blob) => new Promise((res, rej) => {
                    const reader = new FileReader();
                    reader.onload = () => res(reader.result);
                    reader.onerror = rej;
                    reader.readAsDataURL(blob);
                });

                const buildVoicePayload = () => {
                    const payload = {
                        message: text,
                        conversation_id: isPrivateSession ? privateConversationId : activeConversationId,
                        model: modelSelect?.value || 'auto',
                        persist_history: !isPrivateSession,
                        history: getChatHistoryEntries().slice(0, -1).slice(-6)
                    };
                    if (isVoiceMessage) {
                        if (window._lastAudioBlob && !hiddenVoiceTranscript) {
                            payload.message = '';
                        }
                        payload.voice_input = true;
                        if (hiddenVoiceTranscript) {
                            payload.message = hiddenVoiceTranscript;
                            payload.voice_transcript = hiddenVoiceTranscript;
                        }
                    }
                    return payload;
                };

                const buildFormData = () => {
                    const form = new FormData();
                    const payload = buildVoicePayload();
                    form.append('message', payload.message || '');
                    if (payload.voice_input) form.append('voice_input', 'true');
                    if (payload.voice_transcript) form.append('voice_transcript', payload.voice_transcript);
                    form.append('device_time', deviceTime);
                    form.append('device_timezone', deviceTimezone);
                    form.append('conversation_id', isPrivateSession ? privateConversationId : activeConversationId);
                    form.append('model', modelSelect?.value || 'auto');
                    form.append('persist_history', String(payload.persist_history));
                    form.append('history', JSON.stringify(payload.history));
                    if (hasImage) form.append('image', imageInput.files[0]);
                    if (hasDocument) {
                        selectedAttachments.forEach(file => form.append('document', file, file.name));
                    }
                    if (window._lastAudioBlob) form.append('audio', window._lastAudioBlob, 'recording.webm');
                    return form;
                };

                const shouldUseForm = hasImage || hasDocument || window._lastAudioBlob;
                if (shouldUseForm) {
                    try {
                        response = await fetch(backendUrl, {
                            method: 'POST',
                            body: buildFormData()
                        });
                    } catch (err) {
                        if (hasDocument) throw err;
                        console.warn('Form upload failed, will try JSON fallback', err);
                        response = null;
                    }
                }

                if (!response) {
                    const payload = buildVoicePayload();
                    payload.device_time = deviceTime;
                    payload.device_timezone = deviceTimezone;

                    if (window._lastAudioBlob) {
                        try {
                            payload.audio_base64 = await blobToDataURL(window._lastAudioBlob);
                        } catch (err) {
                            console.warn('Failed to convert audio to base64', err);
                        }
                    }
                    if (hasImage) {
                        try {
                            payload.image_base64 = await blobToDataURL(imageInput.files[0]);
                        } catch (err) {
                            console.warn('Failed to convert image to base64', err);
                        }
                    }

                    const supportsStreaming = !hasImage && !hasDocument && !window._lastAudioBlob;
                    if (supportsStreaming) {
                        const streamUrl = getApiUrl('chat/stream');
                        const res = await fetch(streamUrl, {
                            method: 'POST',
                            headers: {
                                'Content-Type': 'application/json',
                                'Accept': 'text/event-stream'
                            },
                            body: JSON.stringify(payload)
                        });

                        if (!res.ok) {
                            const errorData = await res.json().catch(() => ({}));
                            throw new Error(errorData.message || `HTTP ${res.status}`);
                        }
                        const selectedModel = res.headers.get('X-AMEERA-Model');

                        const assistantEl = voiceOnlyTurn ? null : createMessageElement('', 'ai');
                        if (assistantEl) {
                            chat.appendChild(assistantEl);
                            updateRegenerateVisibility();
                            chat.scrollTop = chat.scrollHeight;
                        }

                        if (!res.body) throw new Error('The backend did not provide a response stream.');
                        const reader = res.body.getReader();
                        const decoder = new TextDecoder();
                        const contentDiv = assistantEl?.children[1];
                        const audioQueue = [];
                        let currentAudio = null;
                        let audioPlaybackTask = null;
                        let audioPlaybackError = null;
                        let audioGenerationFailed = false;
                        let audioChunksReceived = false;
                        let streamedReply = '';
                        let streamBuffer = '';
                        let streamError = null;
                        let streamComplete = false;
                        const startAudioPlayback = () => {
                            if (audioPlaybackTask) return;
                            audioPlaybackTask = (async () => {
                                while (audioQueue.length) {
                                    if (voiceOnlyTurn && !voiceModeSession) {
                                        audioQueue.length = 0;
                                        break;
                                    }
                                    const audio = new Audio(audioQueue.shift());
                                    currentAudio = audio;
                                    if (voiceOnlyTurn) voiceModeAudio = audio;
                                    if (voiceOnlyTurn && voiceModeStatus) {
                                        voiceModeStatus.textContent = 'AMEERA is speaking…';
                                        voiceModeOverlay?.classList.remove('thinking', 'listening');
                                        voiceModeOverlay?.classList.add('speaking');
                                    }
                                    const playbackEnded = new Promise((resolve, reject) => {
                                        audio.addEventListener('ended', resolve, { once: true });
                                        audio.addEventListener('pause', resolve, { once: true });
                                        audio.addEventListener('error', () => reject(new Error('Piper audio playback failed.')), { once: true });
                                    });
                                    void playbackEnded.catch(() => {});
                                    try {
                                        await audio.play();
                                        await playbackEnded;
                                    } finally {
                                        if (currentAudio === audio) currentAudio = null;
                                        if (voiceModeAudio === audio) voiceModeAudio = null;
                                    }
                                }
                            })().catch(error => {
                                audioPlaybackError = error;
                                audioQueue.length = 0;
                                console.warn('Piper audio chunk playback failed', error);
                            }).finally(() => {
                                audioPlaybackTask = null;
                                if (audioQueue.length) startAudioPlayback();
                            });
                        };
                        const stopQueuedAudio = () => {
                            audioQueue.length = 0;
                            if (currentAudio) {
                                currentAudio.pause();
                                currentAudio.currentTime = 0;
                            }
                        };
                        const handleStreamEvent = (frame) => {
                            const dataLine = frame.split('\n').find(line => line.startsWith('data:'));
                            if (!dataLine) return;
                            const event = JSON.parse(dataLine.slice(5).trim());
                            if (event.type === 'token') {
                                const textChunk = event.text || '';
                                streamedReply += textChunk;
                                if (contentDiv) contentDiv.textContent += textChunk;
                                chat.scrollTop = chat.scrollHeight;
                            } else if (event.type === 'replace') {
                                if (contentDiv) contentDiv.textContent = '';
                                streamedReply = '';
                                audioChunksReceived = false;
                                audioGenerationFailed = false;
                                audioPlaybackError = null;
                                stopQueuedAudio();
                            } else if (event.type === 'audio' && isVoiceMessage && event.audio) {
                                audioChunksReceived = true;
                                audioQueue.push(event.audio);
                                if (handsFreeMode) handsFreeAwaitingPlayback = true;
                                startAudioPlayback();
                            } else if (event.type === 'audio_error') {
                                audioGenerationFailed = true;
                            } else if (event.type === 'error') {
                                streamError = event.message || 'The response could not be completed.';
                            } else if (event.type === 'done') {
                                streamComplete = true;
                            }
                        };
                        let done = false;
                        while (!done) {
                            const { value, done: streamDone } = await reader.read();
                            done = streamDone;
                            if (value) {
                                streamBuffer += decoder.decode(value, { stream: true });
                                streamBuffer = streamBuffer.replace(/\r\n/g, '\n');
                                let frameEnd;
                                while ((frameEnd = streamBuffer.indexOf('\n\n')) !== -1) {
                                    handleStreamEvent(streamBuffer.slice(0, frameEnd));
                                    streamBuffer = streamBuffer.slice(frameEnd + 2);
                                }
                            }
                        }
                        streamBuffer += decoder.decode();
                        streamBuffer = streamBuffer.replace(/\r\n/g, '\n');
                        if (streamBuffer.trim()) handleStreamEvent(streamBuffer);
                        if (streamError || !streamComplete) {
                            stopQueuedAudio();
                            throw new Error(streamError || 'The response stream ended unexpectedly.');
                        }

                        if (voiceOnlyTurn) recordVoiceOnlyMessage('assistant', streamedReply);
                        if (isVoiceMessage) {
                            while (audioPlaybackTask || audioQueue.length) {
                                if (!audioPlaybackTask) startAudioPlayback();
                                if (audioPlaybackTask) await audioPlaybackTask;
                            }
                            if (
                                voiceModeSession &&
                                streamedReply &&
                                (audioGenerationFailed || audioPlaybackError || !audioChunksReceived)
                            ) {
                                console.warn('Piper streaming playback failed; using browser speech');
                                await speakText(streamedReply);
                            }
                            handsFreeAwaitingPlayback = false;
                        }

                        if (!isPrivateSession) await persistChatHistory();
                        winkFace();
                        setReadyStatus(selectedModel ? `Ready · ${selectedModel}` : 'Ready to chat');
                        setThinking(false);
                        button.disabled = false;
                        button.setAttribute('aria-label', 'Send message');
                        button.title = 'Send message';
                        loader.classList.remove('active');
                        return;
                    }

                    response = await fetch(backendUrl, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(payload)
                    });
                }
            if (!response.ok) {
                const errorData = await response.json().catch(() => ({}));
                throw new Error(errorData.message || `HTTP ${response.status}`);
            }

            let data;
            try {
                data = await response.json();
            } catch (parseErr) {
                // If parsing fails, capture raw text for debugging and show a helpful message
                const raw = await response.text().catch(() => '<no body>');
                console.error('Failed to parse JSON from backend:', parseErr, raw);
                if (!voiceOnlyTurn) addMessage('Received invalid response from backend (see console).', 'ai');
                throw parseErr;
            }
            console.debug('Backend response:', data);
            if (data.audio && isVoiceMessage) {
                if (voiceOnlyTurn) recordVoiceOnlyMessage('assistant', data.reply);
                else addMessage(data.reply, 'ai', !isPrivateSession);
                const shouldSpeakVoice = !voiceOnlyTurn || voiceModeSession;
                handsFreeAwaitingPlayback = handsFreeMode;
                let audio = null;
                if (shouldSpeakVoice) {
                    if (voiceOnlyTurn && voiceModeStatus) {
                        voiceModeStatus.textContent = 'AMEERA is speaking…';
                        voiceModeOverlay?.classList.remove('thinking', 'listening');
                        voiceModeOverlay?.classList.add('speaking');
                    }
                    try {
                        audio = new Audio(data.audio);
                        if (voiceOnlyTurn) voiceModeAudio = audio;
                        const playbackEnded = new Promise((resolve, reject) => {
                            audio.addEventListener('ended', resolve, { once: true });
                            audio.addEventListener('pause', resolve, { once: true });
                            audio.addEventListener('error', reject, { once: true });
                        });
                        await audio.play();
                        await playbackEnded;
                    } catch (err) {
                        if (voiceModeSession) {
                            console.warn('Backend audio playback failed; using browser speech', err);
                            await speakText(data.reply);
                        }
                    } finally {
                        if (voiceModeAudio === audio) voiceModeAudio = null;
                        handsFreeAwaitingPlayback = false;
                    }
                } else {
                    handsFreeAwaitingPlayback = false;
                }
            } else {
                if (voiceOnlyTurn) recordVoiceOnlyMessage('assistant', data.reply);
                else addMessage(data.reply, "ai", !isPrivateSession);
                if (isVoiceMessage && (!voiceOnlyTurn || voiceModeSession)) {
                    handsFreeAwaitingPlayback = handsFreeMode;
                    if (voiceOnlyTurn && voiceModeStatus) {
                        voiceModeStatus.textContent = 'AMEERA is speaking…';
                        voiceModeOverlay?.classList.remove('thinking', 'listening');
                        voiceModeOverlay?.classList.add('speaking');
                    }
                    await speakText(data.reply);
                    handsFreeAwaitingPlayback = false;
                }
            }

            if (!isPrivateSession) await persistChatHistory();
            setReadyStatus(data.model ? `Ready · ${data.model}` : 'Ready to chat');
            winkFace();
        } catch (error) {
            console.error(error);
            const errorMessage = error instanceof Error && error.message !== 'Failed to fetch'
                ? error.message
                : 'Unable to connect to the AMEERA backend.';
            if (!voiceOnlyTurn) addMessage(errorMessage, "ai");
            setStatus(errorMessage);
            if (voiceOnlyTurn && voiceModeStatus) {
                voiceModeStatus.textContent = errorMessage;
                voiceModeOverlay?.classList.remove('thinking', 'speaking');
                voiceModeOverlay?.classList.add('listening');
            }
        } finally {
            button.disabled = false;
            button.setAttribute('aria-label', 'Send message');
            button.title = 'Send message';
            loader.classList.remove("active");
            setThinking(false);
            // clear attachments and voice flag after send
            if (imageInput) imageInput.value = null;
            if (!isPrivateSession) {
                selectedAttachments = [];
                if (attachmentInput) attachmentInput.value = '';
                if (folderInput) folderInput.value = '';
                renderAttachmentList();
            }
            resetVoiceState();
            if (handsFreeMode) {
                handsFreeRequestPending = false;
                if (!handsFreeAwaitingPlayback) {
                    setTimeout(() => restartHandsFreeRecognition?.(), 450);
                    if (voiceModeSession && voiceModeStatus) {
                        voiceModeStatus.textContent = 'Listening…';
                        voiceModeOverlay?.classList.remove('thinking', 'speaking');
                        voiceModeOverlay?.classList.add('listening');
                    }
                }
            }
        }
    };

    button.addEventListener('click', () => sendMessage());

    textarea.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            sendMessage();
        }
    });

    // show "Type Fast" while user types, hide on empty input
    textarea.addEventListener('input', () => {
        const hasText = textarea.value.trim().length > 0;
        showTypingHint(hasText);
        button.hidden = !hasText && selectedAttachments.length === 0;
        if (hiddenVoiceTranscript && textarea.value.trim() !== hiddenVoiceTranscript.trim()) {
            hiddenVoiceTranscript = null;
            lastInputWasVoice = false;
        }
    });

    if (chat) {
        chat.addEventListener('scroll', updateNavbarState);
    }

    drawerOpenButton.addEventListener("click", openDrawer);
    drawerCloseButton.addEventListener("click", closeDrawer);
    drawerOverlay.addEventListener("click", closeDrawer);
    if (miniDrawerOpenButton) miniDrawerOpenButton.addEventListener("click", openDrawer);
    if (openHistoryButton) openHistoryButton.addEventListener("click", openHistoryPanel);
    if (historyCloseButton) historyCloseButton.addEventListener("click", closeHistoryPanel);
    if (historyPanelOverlay) historyPanelOverlay.addEventListener("click", closeHistoryPanel);
    if (saveMemoryButton) saveMemoryButton.addEventListener("click", saveMemory);
    if (newChatButton) newChatButton.addEventListener('click', startNewConversation);
    if (conversationSearch) conversationSearch.addEventListener('input', buildHistoryPanel);

    saveConversations(false);
    renderActiveConversation();
    buildHistoryPanel();
    initializeConversationStorage();

    // Private chat control bindings
    const openPrivateButton = document.getElementById('open-private');
    const privateCloseBtn = document.getElementById('private-close');
    const privateOverlay = document.getElementById('private-chat-overlay');
    if (openPrivateButton) openPrivateButton.addEventListener('click', openPrivateChat);
    if (privateCloseBtn) privateCloseBtn.addEventListener('click', closePrivateChat);
    if (privateOverlay) privateOverlay.addEventListener('click', closePrivateChat);

    const renderAttachmentList = () => {
        if (!attachmentList) return;
        attachmentList.replaceChildren();
        attachmentList.hidden = selectedAttachments.length === 0;
        selectedAttachments.forEach((file, index) => {
            const chip = document.createElement('span');
            chip.className = 'attachment-chip';
            const name = document.createElement('span');
            name.textContent = file.webkitRelativePath || file.name;
            const removeButton = document.createElement('button');
            removeButton.type = 'button';
            removeButton.setAttribute('aria-label', `Remove ${file.name}`);
            removeButton.textContent = '×';
            removeButton.addEventListener('click', () => {
                selectedAttachments.splice(index, 1);
                renderAttachmentList();
                button.hidden = !textarea.value.trim() && selectedAttachments.length === 0;
            });
            chip.append(name, removeButton);
            attachmentList.appendChild(chip);
        });
        button.hidden = !textarea.value.trim() && selectedAttachments.length === 0;
    };

    const closeAttachmentMenu = () => {
        if (!attachmentMenu || !attachmentMenuButton) return;
        attachmentMenu.hidden = true;
        attachmentMenuButton.setAttribute('aria-expanded', 'false');
    };
    if (attachmentMenuButton && attachmentMenu) {
        attachmentMenuButton.addEventListener('click', () => {
            const isOpening = attachmentMenu.hidden;
            attachmentMenu.hidden = !isOpening;
            attachmentMenuButton.setAttribute('aria-expanded', String(isOpening));
        });
        document.addEventListener('click', event => {
            if (!event.target.closest('#attachment-menu, #attachment-menu-button')) closeAttachmentMenu();
        });
    }
    if (addFilesButton && attachmentInput) {
        addFilesButton.addEventListener('click', () => {
            closeAttachmentMenu();
            attachmentInput.click();
        });
    }
    if (addFolderButton && folderInput) {
        addFolderButton.addEventListener('click', () => {
            closeAttachmentMenu();
            folderInput.click();
        });
    }
    const addSelectedAttachments = input => {
        if (!input?.files?.length) return;
        if (!preferences.documentUploadsEnabled) {
            setStatus('File attachments are disabled in Settings.');
            input.value = '';
            return;
        }
        const supportedExtensions = new Set([
            '.pdf', '.txt', '.md', '.csv', '.json', '.docx', '.xlsx', '.pptx',
            '.html', '.htm', '.xml', '.py', '.js', '.ts', '.tsx', '.jsx', '.css',
            '.java', '.cs', '.go', '.rs', '.sql', '.sh', '.bat', '.yml', '.yaml',
            '.toml', '.ini', '.cfg', '.log'
        ]);
        const rejectedNames = [];
        const getAttachmentKey = file => `${file.webkitRelativePath || file.name}:${file.size}:${file.lastModified}`;
        for (const file of input.files) {
            const extension = file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
            if (!supportedExtensions.has(extension)) {
                rejectedNames.push(file.name);
                continue;
            }
            const key = getAttachmentKey(file);
            if (!selectedAttachments.some(item => getAttachmentKey(item) === key)) {
                selectedAttachments.push(file);
            }
        }
        input.value = '';
        renderAttachmentList();
        if (rejectedNames.length) {
            setStatus(`Skipped unsupported file${rejectedNames.length === 1 ? '' : 's'}: ${rejectedNames.join(', ')}`);
        } else if (selectedAttachments.length) {
            setStatus(`${selectedAttachments.length} file${selectedAttachments.length === 1 ? '' : 's'} attached`);
        }
    };
    attachmentInput?.addEventListener('change', () => addSelectedAttachments(attachmentInput));
    folderInput?.addEventListener('change', () => addSelectedAttachments(folderInput));

    // Image upload handling remains available in contexts that provide an image input.
    if (imageBtn && imageInput) {
        imageBtn.addEventListener('click', (e) => {
            e.preventDefault();
            imageInput.click();
        });
        imageInput.addEventListener('change', () => {
            const file = imageInput.files[0];
            if (!file) return;
            addMessage('[Image attached]', 'user');
        });
    }

    const themeSetting = document.getElementById('setting-theme');
    const densitySetting = document.getElementById('setting-density');
    const defaultModelSetting = document.getElementById('setting-default-model');
    const settingsStatus = document.getElementById('settings-status');
    const systemPromptEditor = document.getElementById('system-prompt-editor');
    const systemPromptStatus = document.getElementById('system-prompt-status');
    const saveSystemPromptButton = document.getElementById('save-system-prompt');
    const reloadSystemPromptButton = document.getElementById('reload-system-prompt');
    const projectFileSelect = document.getElementById('project-file-select');
    const projectFilePreview = document.getElementById('project-file-preview');
    const projectFileStatus = document.getElementById('project-file-status');
    const loadProjectFileButton = document.getElementById('load-project-file');
    let systemPromptLoaded = false;
    let projectFilesLoaded = false;

    const loadSystemPrompt = async (forceReload = false) => {
        if (systemPromptLoaded && !forceReload) return;
        systemPromptStatus.textContent = 'Loading current prompt...';
        try {
            const response = await fetch(getApiUrl('settings/prompt'));
            const data = await response.json();
            if (!response.ok) throw new Error(data.message || 'Could not load the prompt.');
            systemPromptEditor.value = data.prompt;
            systemPromptLoaded = true;
            systemPromptStatus.textContent = 'Current prompt loaded.';
        } catch (error) {
            systemPromptStatus.textContent = error.message || 'Could not load the prompt.';
        }
    };

    const loadProjectFileList = async () => {
        if (projectFilesLoaded) return;
        projectFileStatus.textContent = 'Loading project files...';
        try {
            const response = await fetch(getApiUrl('settings/files'));
            const data = await response.json();
            if (!response.ok) throw new Error(data.message || 'Could not list project files.');
            projectFileSelect.replaceChildren(new Option('Choose a project file...', ''));
            data.files.forEach((file) => {
                projectFileSelect.add(new Option(file, file));
            });
            projectFilesLoaded = true;
            projectFileStatus.textContent = data.truncated
                ? 'Showing the first 500 supported source files.'
                : `${data.files.length} supported source files available.`;
        } catch (error) {
            projectFileSelect.replaceChildren(new Option('Project files unavailable', ''));
            projectFileStatus.textContent = error.message || 'Could not list project files.';
        }
    };

    const loadProjectFile = async () => {
        const path = projectFileSelect.value;
        if (!path) {
            projectFileStatus.textContent = 'Choose a project file first.';
            return;
        }
        projectFileStatus.textContent = 'Loading file preview...';
        projectFilePreview.hidden = true;
        try {
            const url = new URL(getApiUrl('settings/files/content'));
            url.searchParams.set('path', path);
            const response = await fetch(url);
            const data = await response.json();
            if (!response.ok) throw new Error(data.message || 'Could not open that file.');
            projectFilePreview.textContent = data.content;
            projectFilePreview.hidden = false;
            projectFileStatus.textContent = data.path;
        } catch (error) {
            projectFileStatus.textContent = error.message || 'Could not open that file.';
        }
    };

    const applyPreferences = () => {
        document.documentElement.dataset.theme = preferences.theme;
        document.documentElement.dataset.density = preferences.density;
        if (modelSelect) modelSelect.value = preferences.defaultModel;

        const setVisible = (selectors, enabled) => {
            selectors.forEach((selector) => {
                document.querySelectorAll(selector).forEach((element) => {
                    element.hidden = !enabled;
                });
            });
        };
        setVisible(['#dictation-btn', '#private-record-btn'], preferences.voiceEnabled);
        setVisible(
            ['#voice-mode'],
            preferences.voiceEnabled && preferences.handsFreeEnabled && preferences.speechOutputEnabled
        );
        setVisible(['#image-btn', '#private-image-btn'], preferences.imageUploadsEnabled);
        setVisible(['#attachment-menu-button'], preferences.documentUploadsEnabled);
        setVisible(['#open-private'], preferences.privateChatEnabled);
        setVisible(['#open-history', '#history-panel', '#history-panel-overlay'], preferences.historyEnabled);
        setVisible(['#prompt-shortcuts-panel', '#welcome-panel .welcome-prompts'], preferences.promptShortcutsEnabled);
        if (!preferences.imageUploadsEnabled) {
            if (imageInput) imageInput.value = '';
            const privateImageInput = document.getElementById('private-image-input');
            if (privateImageInput) privateImageInput.value = '';
        }
        if (!preferences.documentUploadsEnabled) {
            if (attachmentInput) attachmentInput.value = '';
            if (folderInput) folderInput.value = '';
            selectedAttachments = [];
            renderAttachmentList();
            closeAttachmentMenu();
        }

        if (themeSetting) themeSetting.value = preferences.theme;
        if (densitySetting) densitySetting.value = preferences.density;
        if (defaultModelSetting) defaultModelSetting.value = preferences.defaultModel;
        document.getElementById('setting-voice-enabled').checked = preferences.voiceEnabled;
        document.getElementById('setting-hands-free-enabled').checked = preferences.handsFreeEnabled;
        document.getElementById('setting-speech-output-enabled').checked = preferences.speechOutputEnabled;
        document.getElementById('setting-history-enabled').checked = preferences.historyEnabled;
        document.getElementById('setting-prompt-shortcuts-enabled').checked = preferences.promptShortcutsEnabled;
        document.getElementById('setting-commands-enabled').checked = preferences.commandsEnabled;
        document.getElementById('setting-image-uploads-enabled').checked = preferences.imageUploadsEnabled;
        document.getElementById('setting-document-uploads-enabled').checked = preferences.documentUploadsEnabled;
        document.getElementById('setting-private-chat-enabled').checked = preferences.privateChatEnabled;
    };

    const updatePreferences = (changes) => {
        preferences = { ...preferences, ...changes };
        applyPreferences();
        try {
            localStorage.setItem(preferencesStorageKey, JSON.stringify({
                ...preferences,
                modelPreferenceVersion
            }));
        } catch (error) {
            console.error('Could not save AMEERA settings', error);
            settingsStatus.textContent = 'Settings changed but could not be saved in this browser.';
        }
    };

    const bindPreferenceToggle = (elementId, preferenceKey) => {
        const checkbox = document.getElementById(elementId);
        checkbox.addEventListener('change', () => {
            updatePreferences({ [preferenceKey]: checkbox.checked });
            if (
                (!preferences.voiceEnabled || !preferences.handsFreeEnabled || !preferences.speechOutputEnabled)
                && handsFreeMode
            ) {
                stopHandsFreeListening?.();
            }
            if (!preferences.voiceEnabled) {
                stopVoiceCapture?.();
                resetVoiceState();
            }
            if (preferenceKey === 'speechOutputEnabled' && !preferences.speechOutputEnabled) {
                window.speechSynthesis?.cancel();
            }
            if (!preferences.historyEnabled) closeHistoryPanel();
            if (!preferences.privateChatEnabled && isPrivateSession) closePrivateChat();
            settingsStatus.textContent = 'Settings saved on this browser.';
        });
    };

    themeSetting.addEventListener('change', () => {
        updatePreferences({ theme: themeSetting.value });
        settingsStatus.textContent = 'Appearance updated.';
    });
    densitySetting.addEventListener('change', () => {
        updatePreferences({ density: densitySetting.value });
        settingsStatus.textContent = 'Layout updated.';
    });
    defaultModelSetting.addEventListener('change', () => {
        updatePreferences({ defaultModel: defaultModelSetting.value });
        settingsStatus.textContent = 'Default model updated.';
    });
    if (modelSelect) {
        modelSelect.addEventListener('change', () => {
            updatePreferences({ defaultModel: modelSelect.value });
        });
    }
    bindPreferenceToggle('setting-voice-enabled', 'voiceEnabled');
    bindPreferenceToggle('setting-hands-free-enabled', 'handsFreeEnabled');
    bindPreferenceToggle('setting-speech-output-enabled', 'speechOutputEnabled');
    bindPreferenceToggle('setting-history-enabled', 'historyEnabled');
    bindPreferenceToggle('setting-prompt-shortcuts-enabled', 'promptShortcutsEnabled');
    bindPreferenceToggle('setting-commands-enabled', 'commandsEnabled');
    bindPreferenceToggle('setting-image-uploads-enabled', 'imageUploadsEnabled');
    bindPreferenceToggle('setting-document-uploads-enabled', 'documentUploadsEnabled');
    bindPreferenceToggle('setting-private-chat-enabled', 'privateChatEnabled');
    applyPreferences();

    saveSystemPromptButton.addEventListener('click', async () => {
        saveSystemPromptButton.disabled = true;
        systemPromptStatus.textContent = 'Saving prompt...';
        try {
            const response = await fetch(getApiUrl('settings/prompt'), {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ prompt: systemPromptEditor.value })
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.message || 'Could not save the prompt.');
            systemPromptLoaded = true;
            systemPromptStatus.textContent = 'Prompt saved. New responses will use it.';
        } catch (error) {
            systemPromptStatus.textContent = error.message || 'Could not save the prompt.';
        } finally {
            saveSystemPromptButton.disabled = false;
        }
    });
    reloadSystemPromptButton.addEventListener('click', () => loadSystemPrompt(true));
    loadProjectFileButton.addEventListener('click', loadProjectFile);

    // Composer dictation uses browser recognition; voice mode records audio for local transcription.
    const dictationButton = recordBtn;
    if (dictationButton) {
        let recognition = null;
        let recordingState = false;
        let voiceModeDraft = null;
        let voiceStream = null;
        let voiceRecorder = null;
        let voiceAudioContext = null;
        let voiceAnalyser = null;
        let voiceMonitorFrame = null;
        let voiceTranscriptionPending = false;
        const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition || null;

        const setVoiceModeStatus = (text, state) => {
            if (voiceModeStatus) voiceModeStatus.textContent = text;
            if (voiceModeOverlay) {
                voiceModeOverlay.classList.remove('listening', 'thinking', 'speaking');
                if (state) voiceModeOverlay.classList.add(state);
            }
        };

        const setRecordingUI = active => {
            recordingState = active;
            dictationButton.classList.toggle('recording', active && !handsFreeMode);
            dictationButton.setAttribute('aria-pressed', String(active && !handsFreeMode));
            if (active) setPersona('listening');
            else if (!handsFreeMode) setPersona('idle');
        };

        const stopVoiceMonitor = () => {
            if (voiceMonitorFrame !== null) {
                cancelAnimationFrame(voiceMonitorFrame);
                voiceMonitorFrame = null;
            }
        };

        const stopLocalVoiceCapture = () => {
            stopVoiceMonitor();
            if (voiceRecorder && voiceRecorder.state !== 'inactive') {
                voiceRecorder.onstop = null;
                try {
                    voiceRecorder.stop();
                } catch (error) {
                    console.warn('Could not stop the voice recorder', error);
                }
            }
            voiceRecorder = null;
            voiceStream?.getTracks().forEach(track => track.stop());
            voiceStream = null;
            if (voiceAudioContext) {
                void voiceAudioContext.close().catch(error => {
                    console.warn('Could not close the microphone audio context', error);
                });
                voiceAudioContext = null;
                voiceAnalyser = null;
            }
            voiceTranscriptionPending = false;
        };

        const stopVoiceSessionAfterError = message => {
            handsFreeMode = false;
            voiceModeSession = false;
            handsFreeRequestPending = false;
            handsFreeAwaitingPlayback = false;
            voiceModeButton?.setAttribute('aria-pressed', 'false');
            voiceModeButton?.classList.remove('active');
            stopLocalVoiceCapture();
            setRecordingUI(false);
            setVoiceModeStatus(message, null);
            setStatus(message);
        };

        const startVoiceMonitor = recorder => {
            const startedAt = performance.now();
            let lastVoiceAt = null;
            const samples = voiceAnalyser
                ? new Float32Array(voiceAnalyser.fftSize)
                : null;

            const checkAudioLevel = () => {
                if (voiceRecorder !== recorder || recorder.state !== 'recording') return;
                const now = performance.now();
                if (samples && voiceAnalyser) {
                    voiceAnalyser.getFloatTimeDomainData(samples);
                    let sumSquares = 0;
                    for (const sample of samples) sumSquares += sample * sample;
                    const rms = Math.sqrt(sumSquares / samples.length);
                    if (rms > 0.015) lastVoiceAt = now;
                }

                if (
                    (lastVoiceAt !== null && now - lastVoiceAt >= 1200) ||
                    now - startedAt >= 15000
                ) {
                    recorder.stop();
                    return;
                }
                voiceMonitorFrame = requestAnimationFrame(checkAudioLevel);
            };

            voiceMonitorFrame = requestAnimationFrame(checkAudioLevel);
        };

        const startLocalVoiceCapture = async () => {
            if (!handsFreeMode || !voiceModeSession || voiceRecorder || voiceTranscriptionPending) return false;
            if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
                stopVoiceSessionAfterError('Local microphone recording is not supported in this browser.');
                return false;
            }

            try {
                if (!voiceStream) {
                    voiceStream = await navigator.mediaDevices.getUserMedia({
                        audio: {
                            echoCancellation: true,
                            noiseSuppression: true,
                            autoGainControl: true
                        }
                    });
                }
                if (!handsFreeMode || !voiceModeSession) {
                    stopLocalVoiceCapture();
                    return false;
                }

                const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
                if (!voiceAudioContext && AudioContextConstructor) {
                    voiceAudioContext = new AudioContextConstructor();
                    voiceAnalyser = voiceAudioContext.createAnalyser();
                    voiceAnalyser.fftSize = 2048;
                    voiceAudioContext
                        .createMediaStreamSource(voiceStream)
                        .connect(voiceAnalyser);
                }
                if (voiceAudioContext?.state === 'suspended') {
                    await voiceAudioContext.resume();
                }

                const supportedMimeType = [
                    'audio/webm;codecs=opus',
                    'audio/webm',
                    'audio/ogg;codecs=opus'
                ].find(type => MediaRecorder.isTypeSupported(type));
                const recorder = supportedMimeType
                    ? new MediaRecorder(voiceStream, { mimeType: supportedMimeType })
                    : new MediaRecorder(voiceStream);
                const chunks = [];
                voiceRecorder = recorder;
                recorder.addEventListener('dataavailable', event => {
                    if (event.data.size) chunks.push(event.data);
                });
                recorder.addEventListener('error', event => {
                    console.error('Local microphone recording failed', event.error);
                    stopVoiceSessionAfterError('Microphone recording failed. Check your microphone and try again.');
                }, { once: true });
                recorder.addEventListener('start', () => {
                    setRecordingUI(true);
                    setVoiceModeStatus('Listening…', 'listening');
                }, { once: true });
                recorder.addEventListener('stop', () => {
                    stopVoiceMonitor();
                    if (voiceRecorder === recorder) voiceRecorder = null;
                    setRecordingUI(false);
                    if (!voiceModeSession || !handsFreeMode) return;

                    const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
                    if (!blob.size) {
                        setTimeout(() => restartHandsFreeRecognition?.(), 350);
                        return;
                    }

                    voiceTranscriptionPending = true;
                    setVoiceModeStatus('Transcribing…', 'thinking');
                    void (async () => {
                        let shouldRestart = true;
                        try {
                            const form = new FormData();
                            const extension = blob.type.includes('ogg') ? 'ogg' : 'webm';
                            form.append('audio', blob, `voice-input.${extension}`);
                            const response = await fetch(getApiUrl('voice/transcribe'), {
                                method: 'POST',
                                body: form
                            });
                            const data = await response.json().catch(() => ({}));
                            if (!response.ok) {
                                throw new Error(data.message || `Voice transcription failed (HTTP ${response.status}).`);
                            }
                            const transcript = typeof data.transcript === 'string'
                                ? data.transcript.trim()
                                : '';
                            if (!transcript) return;

                            shouldRestart = false;
                            hiddenVoiceTranscript = transcript;
                            lastInputWasVoice = true;
                            textarea.value = transcript;
                            if (voiceModeTranscript) voiceModeTranscript.textContent = `You: ${transcript}`;
                            autoResize();
                            setVoiceModeStatus('AMEERA is thinking…', 'thinking');
                            setStatus('Processing your voice…');
                            voiceTranscriptionPending = false;
                            void sendMessage();
                        } catch (error) {
                            shouldRestart = false;
                            const message = error instanceof Error
                                ? error.message
                                : 'Could not transcribe that recording.';
                            stopVoiceSessionAfterError(`Voice transcription failed: ${message}`);
                        } finally {
                            voiceTranscriptionPending = false;
                            if (
                                shouldRestart &&
                                handsFreeMode &&
                                voiceModeSession &&
                                !handsFreeRequestPending &&
                                !handsFreeAwaitingPlayback
                            ) {
                                setTimeout(() => restartHandsFreeRecognition?.(), 350);
                            }
                        }
                    })();
                }, { once: true });
                recorder.start();
                startVoiceMonitor(recorder);
                return true;
            } catch (error) {
                const message = error instanceof Error && error.name === 'NotAllowedError'
                    ? 'Microphone access was denied. Allow microphone access in browser settings.'
                    : 'Could not start the microphone. Check browser permissions and try again.';
                stopVoiceSessionAfterError(message);
                return false;
            }
        };

        const stopRecognition = () => {
            if (recognition) {
                const activeRecognition = recognition;
                recognition = null;
                activeRecognition.onend = null;
                try {
                    activeRecognition.stop();
                } catch (error) {
                    console.warn('Could not stop speech recognition', error);
                }
            }
            stopLocalVoiceCapture();
            setRecordingUI(false);
        };

        const closeVoiceMode = (status = 'Voice mode ended.') => {
            handsFreeMode = false;
            voiceModeSession = false;
            handsFreeRequestPending = false;
            handsFreeAwaitingPlayback = false;
            stopRecognition();
            window.speechSynthesis?.cancel();
            if (voiceModeAudio) {
                voiceModeAudio.pause();
                voiceModeAudio = null;
            }
            voiceModeButton?.setAttribute('aria-pressed', 'false');
            voiceModeButton?.classList.remove('active');
            voiceModeOverlay?.classList.remove('active', 'listening', 'thinking', 'speaking');
            if (voiceModeOverlay) voiceModeOverlay.hidden = true;
            document.body.classList.remove('voice-mode-open');
            if (voiceModeDraft !== null) {
                if (!textarea.value.trim()) textarea.value = voiceModeDraft;
                voiceModeDraft = null;
                autoResize();
            }
            setRecordingUI(false);
            setStatus(status);
            voiceModeButton?.focus();
        };

        const startRecognition = () => {
            if (!SpeechRecognition || recognition) return false;
            const activeRecognition = new SpeechRecognition();
            recognition = activeRecognition;
            activeRecognition.lang = 'en-US';
            activeRecognition.interimResults = false;
            activeRecognition.maxAlternatives = 1;

            activeRecognition.onstart = () => {
                setRecordingUI(true);
                if (voiceModeSession) setVoiceModeStatus('Listening…', 'listening');
                console.debug('SpeechRecognition started');
            };

            activeRecognition.onresult = event => {
                const transcript = Array.from(event.results)
                    .slice(event.resultIndex)
                    .map(result => result[0]?.transcript || '')
                    .join(' ')
                    .trim();
                if (!transcript) return;
                console.debug('SpeechRecognition transcript:', transcript);

                if (voiceModeSession) {
                    hiddenVoiceTranscript = transcript;
                    lastInputWasVoice = true;
                    textarea.value = transcript;
                    if (voiceModeTranscript) voiceModeTranscript.textContent = `You: ${transcript}`;
                    autoResize();
                    setVoiceModeStatus('AMEERA is thinking…', 'thinking');
                    setStatus('Processing your voice…');
                    setTimeout(() => sendMessage(), 0);
                    return;
                }

                const prefix = textarea.value.trim();
                textarea.value = [prefix, transcript].filter(Boolean).join(' ');
                hiddenVoiceTranscript = null;
                lastInputWasVoice = false;
                autoResize();
                showTypingHint(true);
                button.hidden = false;
                setStatus('Dictation added to your message.');
            };

            activeRecognition.onerror = event => {
                const errorText = event.error || 'unknown microphone error';
                console.error('SpeechRecognition error', errorText);
                if (recognition === activeRecognition) recognition = null;
                recordingState = false;
                setRecordingUI(false);
                if (voiceModeSession) {
                    handsFreeMode = false;
                    voiceModeSession = false;
                    voiceModeButton?.setAttribute('aria-pressed', 'false');
                    voiceModeButton?.classList.remove('active');
                    setVoiceModeStatus(`Microphone stopped: ${errorText}`, null);
                }
                setStatus(`Speech recognition stopped: ${errorText}`);
            };

            activeRecognition.onend = () => {
                if (recognition === activeRecognition) recognition = null;
                recordingState = false;
                setRecordingUI(false);
                if (handsFreeMode && !handsFreeRequestPending && !handsFreeAwaitingPlayback && !textarea.value.trim()) {
                    setTimeout(() => restartHandsFreeRecognition?.(), 350);
                }
            };

            try {
                activeRecognition.start();
                return true;
            } catch (error) {
                console.error('SpeechRecognition start failed', error);
                if (recognition === activeRecognition) recognition = null;
                recordingState = false;
                setRecordingUI(false);
                return false;
            }
        };

        stopVoiceCapture = stopRecognition;
        restartHandsFreeRecognition = () => {
            if (handsFreeMode && voiceModeSession && !voiceRecorder && !recordingState && !voiceTranscriptionPending) {
                void startLocalVoiceCapture();
            }
        };
        stopHandsFreeListening = () => closeVoiceMode('Voice mode stopped in Settings.');

        dictationButton.addEventListener('click', () => {
            if (handsFreeMode) return;
            if (recognition) {
                stopRecognition();
                return;
            }
            if (!SpeechRecognition) {
                setStatus('Dictation is not supported in this browser. Try a Chromium-based browser.');
                return;
            }
            if (!startRecognition()) setStatus('Could not start dictation. Check microphone permissions.');
        });

        const openVoiceMode = () => {
            if (!voiceModeOverlay) return;
            voiceModeOverlay.hidden = false;
            document.body.classList.add('voice-mode-open');
            requestAnimationFrame(() => voiceModeOverlay.classList.add('active'));
            if (voiceModeTranscript) voiceModeTranscript.textContent = 'Speak naturally. AMEERA will reply aloud.';
            voiceModeDraft = textarea.value;
            textarea.value = '';
            autoResize();
            if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
                setVoiceModeStatus('Local microphone recording is not supported in this browser.', null);
                return;
            }
            if (!preferences.voiceEnabled || !preferences.handsFreeEnabled || !preferences.speechOutputEnabled) {
                setVoiceModeStatus('Enable voice, hands-free, and speech output in Settings to continue.', null);
                return;
            }
            voiceModeSession = true;
            handsFreeMode = true;
            voiceModeButton?.setAttribute('aria-pressed', 'true');
            voiceModeButton?.classList.add('active');
            setVoiceModeStatus('Starting microphone…', 'listening');
            void startLocalVoiceCapture();
        };

        voiceModeButton?.addEventListener('click', openVoiceMode);
        voiceModeCloseButton?.addEventListener('click', () => closeVoiceMode());
        voiceModeEndButton?.addEventListener('click', () => closeVoiceMode());
        document.addEventListener('keydown', event => {
            if (event.key === 'Escape' && voiceModeOverlay && !voiceModeOverlay.hidden) closeVoiceMode();
        });
    }

    const clearChatForever = () => {
        forgetChatLocally();
        setStatus("Chat cleared permanently");
        closeDrawer();
    };

    clearButton.addEventListener("click", clearChatForever);

    resetButton.addEventListener("click", () => {
        setStatus("Ready to chat");
        closeDrawer();
    });

    const exampleButtons = document.querySelectorAll(".example-chip");
    exampleButtons.forEach((button) => {
        button.addEventListener("click", () => {
            textarea.value = button.textContent;
            autoResize();
            textarea.focus();
            closeDrawer();
        });
    });
});
