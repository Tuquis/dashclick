// ============================================================
//  CONFIGURAÇÃO DO SUPABASE
// ============================================================
const SUPABASE_URL = 'https://mqwuicqosmkugoihitxs.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1xd3VpY3Fvc21rdWdvaWhpdHhzIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzUwNjcxNTgsImV4cCI6MjA5MDY0MzE1OH0.r4fXiYPo1yMqUkmSQ9zeylmoHNyLXLCGSKJzjKhZBGo';
const { createClient } = supabase;
const db = createClient(SUPABASE_URL, SUPABASE_KEY);

// ============================================================
//  ESTADO GLOBAL
// ============================================================
let currentUser    = null;
let currentProfile = null;
let confirmCallback = null;

// FIX #1: flags que impedem dupla inicialização (getSession + onAuthStateChange)
let adminInitialized      = false;
let alunoInitialized      = false;
let professorInitialized  = false;

// FIX #2: suprime onAuthStateChange durante criação de usuário pelo admin
let suppressAuthChange = false;

// ============================================================
//  UTILITÁRIOS GERAIS
// ============================================================

/** FIX #3: escapa HTML para prevenir XSS */
function escapeHtml(str) {
  if (str == null) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function toast(message, type = 'info', duration = 4000) {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  const icons = { success: '✓', error: '✕', info: 'ℹ', warning: '⚠' };
  el.innerHTML = `<strong>${icons[type] || 'ℹ'}</strong> ${escapeHtml(message)}`;
  container.appendChild(el);
  setTimeout(() => {
    el.classList.add('toast-hide');
    setTimeout(() => el.remove(), 280);
  }, duration);
}

function setLoading(show) {
  document.getElementById('global-spinner').classList.toggle('hidden', !show);
}

function formatarData(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function formatarDataHora(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleDateString('pt-BR', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit'
  });
}

function formatarValor(val) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val || 0);
}

function hoje() {
  return new Date().toISOString().split('T')[0];
}

function iniciais(nome) {
  return (nome || '?').charAt(0).toUpperCase();
}

function renderAvatar(nome, avatarUrl, cls = 'aluno-cell-avatar') {
  const safe = escapeHtml(nome);
  const ini  = escapeHtml(iniciais(nome));
  if (avatarUrl) {
    return `<div class="${cls}"><img src="${escapeHtml(avatarUrl)}" alt="${safe}" onerror="this.parentElement.textContent='${ini}'" /></div>`;
  }
  return `<div class="${cls}">${ini}</div>`;
}

function abrirModal(id) {
  document.getElementById(id).classList.remove('hidden');
}

function fecharModal(id) {
  document.getElementById(id).classList.add('hidden');
}

// ============================================================
//  INICIALIZAÇÃO E AUTENTICAÇÃO
// ============================================================

/**
 * FIX PRINCIPAL: usa onAuthStateChange como única fonte de verdade.
 * INITIAL_SESSION → dispara ao configurar o listener (com sessão ou sem).
 * SIGNED_IN       → dispara no login explícito.
 * SIGNED_OUT      → dispara no logout.
 * Isso elimina a dupla chamada que ocorria com getSession() + onAuthStateChange.
 */
async function init() {
  document.getElementById('page-date').textContent = new Date().toLocaleDateString('pt-BR', {
    weekday: 'long', day: '2-digit', month: 'long', year: 'numeric'
  });

  setLoading(true);

  db.auth.onAuthStateChange(async (event, session) => {
    if (suppressAuthChange) return;

    if (event === 'INITIAL_SESSION' || event === 'SIGNED_IN') {
      if (session && !currentProfile) {
        await carregarPerfil(session.user);
      } else if (!session && event === 'INITIAL_SESSION') {
        setLoading(false);
        mostrarView('login');
      }
    } else if (event === 'SIGNED_OUT') {
      resetApp();
    }
  });
}

/** Reseta o app para o estado inicial */
function resetApp() {
  currentUser        = null;
  currentProfile     = null;
  adminInitialized   = false;
  alunoInitialized   = false;
  professorInitialized = false;
  suppressAuthChange = false;
  if (_agendaClockInterval) { clearInterval(_agendaClockInterval); _agendaClockInterval = null; }
  setLoading(false);
  mostrarView('login');
}

/** Carrega perfil da tabela usuarios e roteia para a view correta */
async function carregarPerfil(user) {
  currentUser = user;
  setLoading(true);
  try {
    const { data, error } = await db
      .from('usuarios')
      .select('*')
      .eq('id', user.id)
      .single();

    if (error || !data) {
      toast('Perfil não encontrado. Contate o administrador.', 'error');
      await db.auth.signOut();
      return;
    }

    currentProfile = data;

    if (data.role === 'admin') {
      inicializarAdmin();
    } else if (data.role === 'professor') {
      inicializarProfessor();
    } else {
      inicializarAluno();
    }
  } catch (err) {
    toast('Erro ao carregar perfil: ' + err.message, 'error');
  } finally {
    setLoading(false);
  }
}

// === FORMULÁRIO DE LOGIN ===
document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email  = document.getElementById('login-email').value.trim();
  const senha  = document.getElementById('login-password').value;
  const btn    = document.getElementById('login-btn');
  const btnText    = btn.querySelector('.btn-text');
  const btnSpinner = btn.querySelector('.btn-spinner');

  // Garante reset visual do botão em qualquer cenário
  function resetBtn() {
    btn.disabled = false;
    btnText.classList.remove('hidden');
    btnSpinner.classList.add('hidden');
  }

  btn.disabled = true;
  btnText.classList.add('hidden');
  btnSpinner.classList.remove('hidden');

  // Timeout de segurança: se a requisição travar por mais de 12s, reseta o botão
  const loginTimeout = setTimeout(() => {
    resetBtn();
    toast('O login demorou muito. Verifique sua conexão e tente novamente.', 'error');
  }, 12000);

  try {
    const { error } = await db.auth.signInWithPassword({ email, password: senha });
    clearTimeout(loginTimeout);
    if (error) throw error;
    // onAuthStateChange cuida do redirecionamento
    // Botão permanece desabilitado enquanto redireciona (resetApp ou carregarPerfil o libera via setLoading)
    // Mas garantimos reset caso onAuthStateChange não dispare
    setTimeout(resetBtn, 5000);
  } catch (err) {
    clearTimeout(loginTimeout);
    resetBtn();
    toast('Credenciais inválidas. Verifique e tente novamente.', 'error');
  }
});

function mostrarView(view) {
  document.querySelectorAll('.view').forEach(v => {
    v.classList.remove('active');
    v.classList.add('hidden');
  });
  const el = document.getElementById(`view-${view}`);
  if (el) {
    el.classList.remove('hidden');
    el.classList.add('active');
  }
}

async function fazerLogout() {
  await db.auth.signOut();
}

// ============================================================
//  LÓGICA DO ADMINISTRADOR / PROFESSOR
// ============================================================

function inicializarAdmin() {
  mostrarView('admin');

  // FIX #1: evita duplo registro de event listeners
  if (adminInitialized) {
    atualizarInfoAdmin();
    adminGoTo('dashboard');
    return;
  }
  adminInitialized = true;

  atualizarInfoAdmin();

  // Sidebar: navegação
  document.querySelectorAll('.nav-item').forEach(item => {
    item.addEventListener('click', () => adminGoTo(item.dataset.section));
  });

  // Logout
  document.getElementById('admin-logout').addEventListener('click', fazerLogout);

  // Sidebar mobile
  document.getElementById('menu-toggle').addEventListener('click', toggleSidebar);
  document.getElementById('sidebar-toggle').addEventListener('click', toggleSidebar);
  document.getElementById('sidebar-overlay').addEventListener('click', toggleSidebar);

  // Fechar modais com [data-close] e clique fora
  document.querySelectorAll('[data-close]').forEach(btn => {
    btn.addEventListener('click', () => fecharModal(btn.dataset.close));
  });
  document.querySelectorAll('.modal-overlay').forEach(overlay => {
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) fecharModal(overlay.id);
    });
  });

  // Abrir modais
  document.getElementById('btn-novo-aluno').addEventListener('click', abrirModalNovoAluno);
  document.getElementById('btn-nova-tarefa').addEventListener('click', abrirModalNovaTarefa);
  document.getElementById('btn-novo-agendamento').addEventListener('click', abrirModalNovoAgendamento);
  document.getElementById('btn-nova-cobranca').addEventListener('click', abrirModalNovaCobranca);

  // Submits
  document.getElementById('form-aluno').addEventListener('submit', salvarAluno);
  document.getElementById('form-tarefa').addEventListener('submit', salvarTarefa);
  document.getElementById('form-agendamento').addEventListener('submit', salvarAgendamento);
  document.getElementById('form-cobranca').addEventListener('submit', salvarCobranca);

  // Select de aluno no cronograma
  document.getElementById('select-aluno-cronograma').addEventListener('change', async (e) => {
    const alunoId = e.target.value;
    document.getElementById('btn-nova-tarefa').disabled = !alunoId;
    if (alunoId) {
      await carregarCronogramaAdmin(alunoId);
    } else {
      document.getElementById('cronograma-container').innerHTML = estadoVazioCronograma();
    }
  });

  // Busca de alunos
  document.getElementById('search-alunos').addEventListener('input', (e) => {
    filtrarAlunos(e.target.value);
  });

  // Confirmação de exclusão
  document.getElementById('btn-confirm-delete').addEventListener('click', () => {
    if (confirmCallback) confirmCallback();
    fecharModal('modal-confirm');
    confirmCallback = null;
  });

  // Preview de evidência
  document.getElementById('evidencia-file').addEventListener('change', previewEvidencia);

  adminGoTo('dashboard');
  iniciarRelogioAgenda();
}

function atualizarInfoAdmin() {
  document.getElementById('admin-name').textContent = currentProfile.nome || 'Admin';
  const adminAvatar = document.getElementById('admin-avatar');
  if (currentProfile.avatar_url) {
    adminAvatar.innerHTML = `<img src="${escapeHtml(currentProfile.avatar_url)}" alt="Avatar" onerror="this.parentElement.textContent='${escapeHtml(iniciais(currentProfile.nome))}'" />`;
  } else {
    adminAvatar.textContent = iniciais(currentProfile.nome);
  }
}

function estadoVazioCronograma() {
  return `<div class="empty-state">
    <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
      <rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>
    </svg>
    <p>Selecione um aluno para ver o cronograma</p>
  </div>`;
}

function previewEvidencia(e) {
  const preview = document.getElementById('evidencia-preview');
  const img     = document.getElementById('evidencia-img');
  if (e.target.files && e.target.files[0]) {
    const reader = new FileReader();
    reader.onload = (evt) => {
      img.src = evt.target.result;
      preview.classList.remove('hidden');
    };
    reader.readAsDataURL(e.target.files[0]);
  } else {
    preview.classList.add('hidden');
  }
}

function adminGoTo(section) {
  document.querySelectorAll('.nav-item').forEach(item => {
    item.classList.toggle('active', item.dataset.section === section);
  });
  document.querySelectorAll('.content-section').forEach(sec => {
    const isActive = sec.id === `section-${section}`;
    sec.classList.toggle('active', isActive);
    sec.classList.toggle('hidden', !isActive);
  });

  const titulos = {
    dashboard  : 'Dashboard',
    alunos     : 'Gestão de Alunos',
    cronograma : 'Cronograma',
    agenda     : 'Agenda Meet',
    financeiro : 'Financeiro',
    desempenho : 'Desempenho Questões',
    atividades : 'Atividades Entregues'
  };
  document.getElementById('page-title').textContent = titulos[section] || section;

  closeSidebar();

  switch (section) {
    case 'dashboard'  : carregarDashboard();    break;
    case 'alunos'     : carregarAlunos();       break;
    case 'cronograma' : carregarSelectAlunos(); break;
    case 'agenda'     : carregarAgenda();       break;
    case 'financeiro' : carregarFinanceiro();   break;
    case 'desempenho' : carregarDesempenho();   break;
    case 'atividades' : carregarAtividades();   break;
  }
}

function toggleSidebar() {
  const sidebar = document.getElementById('sidebar');
  const overlay = document.getElementById('sidebar-overlay');
  const isOpen  = sidebar.classList.contains('open');
  sidebar.classList.toggle('open', !isOpen);
  overlay.classList.toggle('open', !isOpen);
}

function closeSidebar() {
  document.getElementById('sidebar').classList.remove('open');
  document.getElementById('sidebar-overlay').classList.remove('open');
}

// ============================================================
//  DASHBOARD
// ============================================================

async function carregarDashboard() {
  try {
    // KPI: total de alunos
    const { count: totalAlunos } = await db
      .from('usuarios').select('*', { count: 'exact', head: true }).eq('role', 'aluno');
    document.getElementById('kpi-total-alunos').textContent = totalAlunos ?? '—';

    // KPI: aulas hoje
    const inicioDia = new Date(); inicioDia.setHours(0, 0, 0, 0);
    const fimDia    = new Date(); fimDia.setHours(23, 59, 59, 999);
    const { count: aulasHoje } = await db
      .from('agenda_meet').select('*', { count: 'exact', head: true })
      .gte('data_aula', inicioDia.toISOString())
      .lte('data_aula', fimDia.toISOString());
    document.getElementById('kpi-aulas-hoje').textContent = aulasHoje ?? '—';

    // KPI: atividades entregues (tarefas concluídas com evidência)
    const { count: atividadesEntregues } = await db
      .from('cronogramas').select('*', { count: 'exact', head: true }).eq('concluido', true);
    document.getElementById('kpi-atividades-entregues').textContent = atividadesEntregues ?? '—';

    // KPI: aulas esta semana (próximos 7 dias)
    const iniciaSemana = new Date(); iniciaSemana.setHours(0, 0, 0, 0);
    const fimSemana    = new Date(); fimSemana.setDate(fimSemana.getDate() + 7); fimSemana.setHours(23, 59, 59, 999);
    const { count: aulasSemana } = await db
      .from('agenda_meet').select('*', { count: 'exact', head: true })
      .gte('data_aula', iniciaSemana.toISOString())
      .lte('data_aula', fimSemana.toISOString());
    document.getElementById('kpi-aulas-semana').textContent = aulasSemana ?? '—';

    // KPI: financeiro (atualiza vencidos primeiro)
    await verificarVencimentos();
    const { count: pendentes } = await db
      .from('financeiro').select('*', { count: 'exact', head: true }).eq('status', 'pendente');
    const { count: vencidos } = await db
      .from('financeiro').select('*', { count: 'exact', head: true }).eq('status', 'vencido');
    document.getElementById('kpi-pendentes').textContent = pendentes ?? '—';
    document.getElementById('kpi-vencidos').textContent  = vencidos  ?? '—';

    // Lista: próximas aulas
    const { data: proximas } = await db
      .from('agenda_meet')
      .select('*, aluno:aluno_id(nome), professor:professor_id(nome)')
      .gte('data_aula', new Date().toISOString())
      .order('data_aula', { ascending: true })
      .limit(5);

    const divProximas = document.getElementById('dashboard-proximas-aulas');
    if (!proximas || proximas.length === 0) {
      divProximas.innerHTML = '<p class="list-empty-state">Nenhuma aula agendada.</p>';
    } else {
      divProximas.innerHTML = `<div class="dash-list">${proximas.map(a => `
        <div class="dash-item">
          <div class="dash-item-dot" style="background:var(--purple-500)"></div>
          <div style="flex:1">
            <strong>${escapeHtml(a.aluno?.nome)}</strong> com ${escapeHtml(a.professor?.nome || '—')}
          </div>
          <span style="font-size:0.8125rem;color:var(--gray-400);font-family:'JetBrains Mono',monospace">
            ${formatarDataHora(a.data_aula)}
          </span>
        </div>`).join('')}</div>`;
    }

    // Lista: cobranças recentes
    const { data: cobrancas } = await db
      .from('financeiro')
      .select('*, aluno:aluno_id(nome)')
      .order('created_at', { ascending: false })
      .limit(5);

    const divCobrancas = document.getElementById('dashboard-cobrancas');
    if (!cobrancas || cobrancas.length === 0) {
      divCobrancas.innerHTML = '<p class="list-empty-state">Nenhuma cobrança encontrada.</p>';
    } else {
      divCobrancas.innerHTML = `<div class="dash-list">${cobrancas.map(c => `
        <div class="dash-item">
          <div class="dash-item-dot" style="background:${
            c.status === 'pago' ? 'var(--green-600)' :
            c.status === 'vencido' ? 'var(--red-600)' : 'var(--yellow-600)'
          }"></div>
          <div style="flex:1"><strong>${escapeHtml(c.aluno?.nome || '—')}</strong></div>
          <span style="font-family:'JetBrains Mono',monospace;font-weight:600">${formatarValor(c.valor)}</span>
          <span class="badge badge-${escapeHtml(c.status)}">${escapeHtml(c.status)}</span>
        </div>`).join('')}</div>`;
    }

    // Hook de notificação — enviar resumo por e-mail (descomente e configure)
    // await notificarAdminDashboard({ aulasHoje, pendentes, vencidos });
  } catch (err) {
    toast('Erro ao carregar dashboard: ' + err.message, 'error');
  }
}

// ============================================================
//  GESTÃO DE ALUNOS
// ============================================================

async function carregarAlunos() {
  document.getElementById('tbody-alunos').innerHTML =
    '<tr><td colspan="5" class="table-loading">Carregando...</td></tr>';
  try {
    const { data, error } = await db.from('usuarios').select('*').order('nome');
    if (error) throw error;

    await verificarVencimentos();
    const { data: financeiro } = await db.from('financeiro').select('aluno_id, status');

    const statusMap = {};
    const prioridade = { vencido: 3, pendente: 2, pago: 1 };
    (financeiro || []).forEach(f => {
      const atual = statusMap[f.aluno_id];
      if (!atual || prioridade[f.status] > prioridade[atual]) statusMap[f.aluno_id] = f.status;
    });

    renderTabelaAlunos(data || [], statusMap);
  } catch (err) {
    toast('Erro ao carregar usuários: ' + err.message, 'error');
  }
}

function renderTabelaAlunos(usuarios, statusMap) {
  const tbody = document.getElementById('tbody-alunos');
  if (!usuarios.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="table-loading">Nenhum usuário cadastrado.</td></tr>';
    return;
  }
  tbody.innerHTML = usuarios.map(u => {
    const status = statusMap[u.id];
    const statusBadge = status
      ? `<span class="badge badge-${escapeHtml(status)}">${escapeHtml(status)}</span>`
      : `<span style="color:var(--gray-300);font-size:0.75rem">—</span>`;
    return `
      <tr>
        <td>
          <div class="aluno-cell">
            ${renderAvatar(u.nome, u.avatar_url)}
            <div><div class="aluno-cell-name">${escapeHtml(u.nome || '—')}</div></div>
          </div>
        </td>
        <td><span class="aluno-cell-email">${escapeHtml(u.email || '—')}</span></td>
        <td><span class="badge badge-${escapeHtml(u.role)}">${escapeHtml(u.role)}</span></td>
        <td>${statusBadge}</td>
        <td>
          <div class="table-actions">
            <button class="action-btn" title="Editar" data-id="${escapeHtml(u.id)}" onclick="abrirModalEditarAluno(this.dataset.id)">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
            </button>
            <button class="action-btn danger" title="Excluir" data-id="${escapeHtml(u.id)}" data-nome="${escapeHtml(u.nome || '')}" onclick="confirmarExclusaoAluno(this.dataset.id, this.dataset.nome)">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
            </button>
          </div>
        </td>
      </tr>`;
  }).join('');
}

function filtrarAlunos(busca) {
  const termo = busca.toLowerCase();
  document.querySelectorAll('#tbody-alunos tr').forEach(linha => {
    linha.style.display = linha.textContent.toLowerCase().includes(termo) ? '' : 'none';
  });
}

function abrirModalNovoAluno() {
  document.getElementById('modal-aluno-title').textContent = 'Novo Usuário';
  document.getElementById('aluno-id').value = '';
  document.getElementById('form-aluno').reset();
  document.getElementById('senha-hint').textContent = '(obrigatório para novo usuário)';
  abrirModal('modal-aluno');
}

async function abrirModalEditarAluno(id) {
  const { data, error } = await db.from('usuarios').select('*').eq('id', id).single();
  if (error || !data) { toast('Erro ao carregar dados.', 'error'); return; }

  document.getElementById('modal-aluno-title').textContent = 'Editar Usuário';
  document.getElementById('aluno-id').value   = data.id;
  document.getElementById('aluno-nome').value  = data.nome  || '';
  document.getElementById('aluno-email').value = data.email || '';
  document.getElementById('aluno-senha').value = '';
  document.getElementById('aluno-role').value  = data.role  || 'aluno';
  document.getElementById('aluno-avatar').value = '';
  document.getElementById('senha-hint').textContent = '(deixe em branco para não alterar)';
  abrirModal('modal-aluno');
}

async function salvarAluno(e) {
  e.preventDefault();
  const id    = document.getElementById('aluno-id').value;
  const nome  = document.getElementById('aluno-nome').value.trim();
  const email = document.getElementById('aluno-email').value.trim();
  const senha = document.getElementById('aluno-senha').value;
  const role  = document.getElementById('aluno-role').value;
  const fileInput = document.getElementById('aluno-avatar');
  let avatarUrl = null;

  setLoading(true);
  try {
    // Upload de avatar (se informado)
    if (fileInput.files && fileInput.files.length > 0) {
      const file     = fileInput.files[0];
      const safeName = file.name.replace(/[^a-zA-Z0-9.\-_]/g, '');
      const filePath = `avatars/${Date.now()}_${safeName}`;
      const { error: uploadErr } = await db.storage.from('avatars').upload(filePath, file);
      if (uploadErr) throw new Error('Erro no upload do avatar: ' + uploadErr.message);
      const { data: pubData } = db.storage.from('avatars').getPublicUrl(filePath);
      avatarUrl = pubData.publicUrl;
    }

    if (id) {
      // === EDITAR usuário existente ===
      if (!avatarUrl) {
        const { data: curr } = await db.from('usuarios').select('avatar_url').eq('id', id).single();
        if (curr) avatarUrl = curr.avatar_url;
      }
      const update = { nome, email, role };
      if (avatarUrl) update.avatar_url = avatarUrl;
      const { error } = await db.from('usuarios').update(update).eq('id', id);
      if (error) throw error;
      toast('Usuário atualizado com sucesso!', 'success');

    } else {
      // === CRIAR novo usuário ===
      if (!senha || senha.length < 6) {
        toast('A senha deve ter pelo menos 6 caracteres.', 'warning');
        setLoading(false);
        return;
      }

      // FIX #2: salva sessão do admin antes do signUp (que faz login como novo usuário)
      const { data: { session: adminSession } } = await db.auth.getSession();

      suppressAuthChange = true;
      try {
        const { data: authData, error: authError } = await db.auth.signUp({ email, password: senha });
        if (authError) throw authError;

        const userId = authData.user?.id;
        if (!userId) throw new Error('Falha ao obter ID do usuário criado.');

        const { error: insertError } = await db.from('usuarios').insert({
          id: userId, nome, email, role, avatar_url: avatarUrl || null
        });
        if (insertError) throw insertError;

        // FIX #2: restaura sessão do admin após criação do usuário
        if (adminSession) {
          await db.auth.setSession({
            access_token : adminSession.access_token,
            refresh_token: adminSession.refresh_token
          });
        }
      } finally {
        suppressAuthChange = false;
      }

      toast('Usuário criado com sucesso!', 'success');
    }

    fecharModal('modal-aluno');
    await carregarAlunos();
  } catch (err) {
    toast('Erro: ' + (err.message || 'Operação falhou'), 'error');
  } finally {
    setLoading(false);
  }
}

function confirmarExclusaoAluno(id, nome) {
  document.getElementById('confirm-message').textContent =
    `Deseja excluir o usuário "${nome}"? Esta ação não pode ser desfeita.`;
  confirmCallback = async () => {
    setLoading(true);
    try {
      const { error } = await db.from('usuarios').delete().eq('id', id);
      if (error) throw error;
      toast('Usuário excluído.', 'success');
      carregarAlunos();
    } catch (err) {
      toast('Erro ao excluir: ' + err.message, 'error');
    } finally {
      setLoading(false);
    }
  };
  abrirModal('modal-confirm');
}

// ============================================================
//  CRONOGRAMA — ADMIN
// ============================================================

async function carregarSelectAlunos() {
  try {
    const { data } = await db.from('usuarios').select('id, nome').eq('role', 'aluno').order('nome');
    const sel  = document.getElementById('select-aluno-cronograma');
    const opts = (data || []).map(a => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.nome)}</option>`).join('');
    sel.innerHTML = '<option value="">— Selecionar aluno —</option>' + opts;
    sel.value = '';
    document.getElementById('btn-nova-tarefa').disabled = true;
    document.getElementById('cronograma-container').innerHTML = estadoVazioCronograma();
  } catch (err) {
    toast('Erro ao carregar alunos: ' + err.message, 'error');
  }
}

const DIAS_ORDEM = ['Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado', 'Domingo'];

async function carregarCronogramaAdmin(alunoId) {
  setLoading(true);
  try {
    const { data, error } = await db
      .from('cronogramas').select('*').eq('aluno_id', alunoId).order('dia_semana');
    if (error) throw error;

    const porDia = {};
    DIAS_ORDEM.forEach(d => { porDia[d] = []; });
    (data || []).forEach(t => {
      if (porDia[t.dia_semana]) porDia[t.dia_semana].push(t);
      else porDia[t.dia_semana] = [t];
    });

    const container = document.getElementById('cronograma-container');
    if (!data || data.length === 0) {
      container.innerHTML = `<div class="empty-state">
        <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
          <rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>
        </svg>
        <p>Nenhuma tarefa cadastrada para este aluno.</p>
      </div>`;
      return;
    }

    const diasHtml = DIAS_ORDEM.map(dia => {
      const tarefas = porDia[dia] || [];
      if (!tarefas.length) return '';
      return `
        <div class="dia-card">
          <div class="dia-header">
            <span>${escapeHtml(dia)}</span>
            <span style="font-size:0.75rem;opacity:0.7">${tarefas.length} tarefa${tarefas.length > 1 ? 's' : ''}</span>
          </div>
          <div class="dia-tarefas">
            ${tarefas.map(t => `
              <div class="tarefa-item ${t.concluido ? 'concluida' : ''}">
                <div class="tarefa-check">
                  ${t.concluido ? `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="20 6 9 17 4 12"/></svg>` : ''}
                </div>
                <div class="tarefa-body">
                  <div class="tarefa-texto">${escapeHtml(t.tarefa)}</div>
                  ${t.concluido && t.foto_url ? `
                    <div class="tarefa-evidencia">
                      <img src="${escapeHtml(t.foto_url)}" alt="Evidência" title="Clique para ampliar"
                        onclick="window.open('${escapeHtml(t.foto_url)}','_blank')" />
                      <a href="${escapeHtml(t.foto_url)}" download target="_blank" class="btn btn-sm btn-outline" style="margin-top:6px;font-size:0.75rem">
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                        Salvar
                      </a>
                    </div>` : ''}
                </div>
                <div class="tarefa-actions">
                  <button class="action-btn danger" title="Excluir tarefa"
                    data-id="${escapeHtml(t.id)}"
                    onclick="confirmarExclusaoTarefa(this.dataset.id)">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
                  </button>
                </div>
              </div>`).join('')}
          </div>
        </div>`;
    }).filter(Boolean).join('');

    container.innerHTML = `<div class="cronograma-dias">${diasHtml}</div>`;
  } catch (err) {
    toast('Erro ao carregar cronograma: ' + err.message, 'error');
  } finally {
    setLoading(false);
  }
}

function abrirModalNovaTarefa() {
  document.getElementById('modal-tarefa-title').textContent = 'Nova Tarefa';
  document.getElementById('tarefa-id').value = '';
  document.getElementById('form-tarefa').reset();
  abrirModal('modal-tarefa');
}

async function salvarTarefa(e) {
  e.preventDefault();
  const alunoId = document.getElementById('select-aluno-cronograma').value;
  if (!alunoId) { toast('Selecione um aluno primeiro.', 'warning'); return; }

  const dia    = document.getElementById('tarefa-dia').value;
  const tarefa = document.getElementById('tarefa-descricao').value.trim();

  setLoading(true);
  try {
    const { error } = await db.from('cronogramas').insert({
      aluno_id: alunoId, dia_semana: dia, tarefa, concluido: false
    });
    if (error) throw error;
    toast('Tarefa adicionada!', 'success');
    fecharModal('modal-tarefa');
    carregarCronogramaAdmin(alunoId);
  } catch (err) {
    toast('Erro ao salvar tarefa: ' + err.message, 'error');
  } finally {
    setLoading(false);
  }
}

function confirmarExclusaoTarefa(id) {
  document.getElementById('confirm-message').textContent = 'Deseja excluir esta tarefa?';
  confirmCallback = async () => {
    setLoading(true);
    try {
      const { error } = await db.from('cronogramas').delete().eq('id', id);
      if (error) throw error;
      toast('Tarefa excluída.', 'success');
      const alunoId = document.getElementById('select-aluno-cronograma').value;
      if (alunoId) carregarCronogramaAdmin(alunoId);
    } catch (err) {
      toast('Erro ao excluir: ' + err.message, 'error');
    } finally {
      setLoading(false);
    }
  };
  abrirModal('modal-confirm');
}

// ============================================================
//  AGENDA MEET — ADMIN
// ============================================================

// Timer automático: remove aulas passadas do painel a cada minuto
let _agendaClockInterval = null;
function iniciarRelogioAgenda() {
  if (_agendaClockInterval) return; // já rodando
  _agendaClockInterval = setInterval(() => {
    // Só atualiza se a seção agenda estiver visível
    const secAgenda = document.getElementById('section-agenda');
    if (secAgenda && secAgenda.classList.contains('active')) {
      carregarAgenda();
    }
    // Também atualiza dashboard se estiver visível
    const secDash = document.getElementById('section-dashboard');
    if (secDash && secDash.classList.contains('active')) {
      carregarDashboard();
    }
  }, 60000); // 60 segundos
}

async function carregarAgenda() {
  const tbody = document.getElementById('tbody-agenda');
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="6" class="table-loading">Carregando...</td></tr>';
  try {
    const agora = new Date();
    const { data, error } = await db
      .from('agenda_meet')
      .select('*, aluno:aluno_id(nome, avatar_url), professor:professor_id(nome)')
      .gte('data_aula', agora.toISOString())
      .order('data_aula', { ascending: true });
    if (error) throw error;

    if (!data || data.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" class="table-loading">Nenhum agendamento futuro.</td></tr>';
      return;
    }

    tbody.innerHTML = data.map(a => `
      <tr>
        <td>
          <div class="aluno-cell">
            ${renderAvatar(a.aluno?.nome, a.aluno?.avatar_url)}
            <span class="aluno-cell-name">${escapeHtml(a.aluno?.nome || '—')}</span>
          </div>
        </td>
        <td>${escapeHtml(a.professor?.nome || '—')}</td>
        <td style="font-family:'JetBrains Mono',monospace;font-size:0.8125rem">${formatarDataHora(a.data_aula)}</td>
        <td style="max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(a.conteudo_programado || '—')}</td>
        <td>${a.link_meet
          ? `<a href="${escapeHtml(a.link_meet)}" target="_blank" rel="noopener" class="meet-link">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
              Entrar
            </a>` : '—'}</td>
        <td>
          <div class="table-actions">
            <button class="action-btn" title="Editar"
              data-id="${escapeHtml(a.id)}" onclick="abrirModalEditarAgendamento(this.dataset.id)">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
            </button>
            <button class="action-btn danger" title="Excluir"
              data-id="${escapeHtml(a.id)}" onclick="confirmarExclusaoAgendamento(this.dataset.id)">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
            </button>
          </div>
        </td>
      </tr>`).join('');
  } catch (err) {
    toast('Erro ao carregar agenda: ' + err.message, 'error');
  }
}

async function popularSelectsAgendamento() {
  const [{ data: alunos }, { data: profs }] = await Promise.all([
    db.from('usuarios').select('id, nome').eq('role', 'aluno').order('nome'),
    db.from('usuarios').select('id, nome').eq('role', 'professor').order('nome')
  ]);

  const selAluno = document.getElementById('agendamento-aluno');
  const selProf  = document.getElementById('agendamento-professor');
  const vAluno   = selAluno.value;
  const vProf    = selProf.value;

  selAluno.innerHTML = '<option value="">— Selecione o aluno —</option>' +
    (alunos || []).map(a => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.nome)}</option>`).join('');
  selProf.innerHTML  = '<option value="">— Selecione o professor —</option>' +
    (profs  || []).map(p => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.nome)}</option>`).join('');

  if (vAluno) selAluno.value = vAluno;
  if (vProf)  selProf.value  = vProf;
}

async function abrirModalNovoAgendamento() {
  document.getElementById('modal-agendamento-title').textContent = 'Novo Agendamento';
  document.getElementById('agendamento-id').value = '';
  document.getElementById('form-agendamento').reset();
  await popularSelectsAgendamento();
  abrirModal('modal-agendamento');
}

async function abrirModalEditarAgendamento(id) {
  const { data, error } = await db.from('agenda_meet').select('*').eq('id', id).single();
  if (error || !data) { toast('Erro ao carregar agendamento.', 'error'); return; }

  document.getElementById('modal-agendamento-title').textContent = 'Editar Agendamento';
  document.getElementById('agendamento-id').value = data.id;
  await popularSelectsAgendamento();
  document.getElementById('agendamento-aluno').value    = data.aluno_id    || '';
  document.getElementById('agendamento-professor').value = data.professor_id || '';
  const dt     = new Date(data.data_aula);
  const dtLocal = new Date(dt.getTime() - dt.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  document.getElementById('agendamento-data').value     = dtLocal;
  document.getElementById('agendamento-link').value     = data.link_meet           || '';
  document.getElementById('agendamento-conteudo').value = data.conteudo_programado || '';
  abrirModal('modal-agendamento');
}

async function salvarAgendamento(e) {
  e.preventDefault();
  const id          = document.getElementById('agendamento-id').value;
  const alunoId     = document.getElementById('agendamento-aluno').value;
  const professorId = document.getElementById('agendamento-professor').value;
  const dataVal     = document.getElementById('agendamento-data').value;

  if (!alunoId)     { toast('Selecione um aluno.', 'warning');           return; }
  if (!professorId) { toast('Selecione um professor.', 'warning');       return; }
  if (!dataVal)     { toast('Informe a data e hora da aula.', 'warning'); return; }

  const dataAula = new Date(dataVal);
  if (isNaN(dataAula.getTime())) { toast('Data inválida.', 'warning'); return; }

  const linkRaw = document.getElementById('agendamento-link').value.trim();
  // Adiciona https:// automaticamente se o usuário não informar protocolo
  let linkNorm = linkRaw || null;
  if (linkNorm && !/^https?:\/\//i.test(linkNorm)) {
    linkNorm = 'https://' + linkNorm;
  }
  const payload = {
    aluno_id    : alunoId,
    professor_id: professorId,
    data_aula   : dataAula.toISOString(),
    link_meet   : linkNorm,
    conteudo_programado: document.getElementById('agendamento-conteudo').value.trim() || null
  };

  setLoading(true);
  try {
    if (id) {
      const { error } = await db.from('agenda_meet').update(payload).eq('id', id);
      if (error) throw error;
      toast('Agendamento atualizado!', 'success');
    } else {
      const { error } = await db.from('agenda_meet').insert(payload);
      if (error) throw error;
      toast('Agendamento criado!', 'success');

      // Hook: notifica professor por e-mail/WhatsApp (configure o endpoint)
      // await notificarProfessorNovaAula(payload, professorId);
    }
    fecharModal('modal-agendamento');
    await carregarAgenda();
  } catch (err) {
    toast('Erro ao salvar: ' + (err.message || 'Operação falhou'), 'error');
  } finally {
    setLoading(false);
  }
}

function confirmarExclusaoAgendamento(id) {
  document.getElementById('confirm-message').textContent = 'Deseja excluir este agendamento?';
  confirmCallback = async () => {
    setLoading(true);
    try {
      const { error } = await db.from('agenda_meet').delete().eq('id', id);
      if (error) throw error;
      toast('Agendamento excluído.', 'success');
      carregarAgenda();
    } catch (err) {
      toast('Erro ao excluir: ' + err.message, 'error');
    } finally {
      setLoading(false);
    }
  };
  abrirModal('modal-confirm');
}

// ============================================================
//  FINANCEIRO — ADMIN
// ============================================================

async function verificarVencimentos() {
  try {
    const { data } = await db
      .from('financeiro').select('id').eq('status', 'pendente').lt('data_vencimento', hoje());
    if (data && data.length > 0) {
      await db.from('financeiro').update({ status: 'vencido' }).in('id', data.map(d => d.id));
    }
  } catch (err) {
    console.warn('Erro ao verificar vencimentos:', err);
  }
}

async function carregarFinanceiro() {
  document.getElementById('tbody-financeiro').innerHTML =
    '<tr><td colspan="5" class="table-loading">Carregando...</td></tr>';
  try {
    await verificarVencimentos();
    const { data, error } = await db
      .from('financeiro')
      .select('*, aluno:aluno_id(nome, avatar_url)')
      .order('data_vencimento', { ascending: false });
    if (error) throw error;

    const pagos     = (data || []).filter(c => c.status === 'pago').length;
    const pendentes = (data || []).filter(c => c.status === 'pendente').length;
    const vencidos  = (data || []).filter(c => c.status === 'vencido').length;

    document.getElementById('fin-summary').innerHTML = `
      <div class="fin-badge fin-badge-green">✓ ${pagos} pago${pagos !== 1 ? 's' : ''}</div>
      <div class="fin-badge fin-badge-yellow">&#9203; ${pendentes} pendente${pendentes !== 1 ? 's' : ''}</div>
      <div class="fin-badge fin-badge-red">&#9888; ${vencidos} vencido${vencidos !== 1 ? 's' : ''}</div>`;

    const tbody = document.getElementById('tbody-financeiro');
    if (!data || data.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" class="table-loading">Nenhuma cobrança cadastrada.</td></tr>';
      return;
    }

    tbody.innerHTML = data.map(c => `
      <tr>
        <td>
          <div class="aluno-cell">
            ${renderAvatar(c.aluno?.nome, c.aluno?.avatar_url)}
            <span class="aluno-cell-name">${escapeHtml(c.aluno?.nome || '—')}</span>
          </div>
        </td>
        <td style="font-family:'JetBrains Mono',monospace;font-weight:700">${formatarValor(c.valor)}</td>
        <td style="font-family:'JetBrains Mono',monospace;font-size:0.8125rem">${formatarData(c.data_vencimento)}</td>
        <td><span class="badge badge-${escapeHtml(c.status)}">${escapeHtml(c.status)}</span></td>
        <td>
          <div class="table-actions">
            <button class="action-btn" title="Editar"
              data-id="${escapeHtml(c.id)}" onclick="abrirModalEditarCobranca(this.dataset.id)">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
            </button>
            <button class="action-btn danger" title="Excluir"
              data-id="${escapeHtml(c.id)}" onclick="confirmarExclusaoCobranca(this.dataset.id)">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
            </button>
          </div>
        </td>
      </tr>`).join('');
  } catch (err) {
    toast('Erro ao carregar financeiro: ' + err.message, 'error');
  }
}

async function popularSelectCobranca() {
  const { data } = await db.from('usuarios').select('id, nome').eq('role', 'aluno').order('nome');
  const sel = document.getElementById('cobranca-aluno');
  sel.innerHTML = '<option value="">— Selecione o aluno —</option>' +
    (data || []).map(a => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.nome)}</option>`).join('');
}

function abrirModalNovaCobranca() {
  document.getElementById('modal-cobranca-title').textContent = 'Nova Cobrança';
  document.getElementById('cobranca-id').value = '';
  document.getElementById('form-cobranca').reset();
  document.getElementById('status-field').style.display = 'none';
  popularSelectCobranca();
  abrirModal('modal-cobranca');
}

async function abrirModalEditarCobranca(id) {
  const { data, error } = await db.from('financeiro').select('*').eq('id', id).single();
  if (error || !data) { toast('Erro ao carregar cobrança.', 'error'); return; }

  await popularSelectCobranca();
  document.getElementById('modal-cobranca-title').textContent = 'Editar Cobrança';
  document.getElementById('cobranca-id').value         = data.id;
  document.getElementById('cobranca-aluno').value      = data.aluno_id;
  document.getElementById('cobranca-valor').value      = data.valor;
  document.getElementById('cobranca-vencimento').value = data.data_vencimento;
  document.getElementById('cobranca-status').value     = data.status;
  document.getElementById('status-field').style.display = 'flex';
  abrirModal('modal-cobranca');
}

async function salvarCobranca(e) {
  e.preventDefault();
  const id = document.getElementById('cobranca-id').value;
  const payload = {
    aluno_id       : document.getElementById('cobranca-aluno').value,
    valor          : parseFloat(document.getElementById('cobranca-valor').value),
    data_vencimento: document.getElementById('cobranca-vencimento').value,
    status         : id ? document.getElementById('cobranca-status').value : 'pendente'
  };

  setLoading(true);
  try {
    if (id) {
      const { error } = await db.from('financeiro').update(payload).eq('id', id);
      if (error) throw error;
      toast('Cobrança atualizada!', 'success');
    } else {
      const { error } = await db.from('financeiro').insert(payload);
      if (error) throw error;
      toast('Cobrança criada!', 'success');
    }
    fecharModal('modal-cobranca');
    carregarFinanceiro();
  } catch (err) {
    toast('Erro ao salvar: ' + err.message, 'error');
  } finally {
    setLoading(false);
  }
}

function confirmarExclusaoCobranca(id) {
  document.getElementById('confirm-message').textContent = 'Deseja excluir esta cobrança?';
  confirmCallback = async () => {
    setLoading(true);
    try {
      const { error } = await db.from('financeiro').delete().eq('id', id);
      if (error) throw error;
      toast('Cobrança excluída.', 'success');
      carregarFinanceiro();
    } catch (err) {
      toast('Erro ao excluir: ' + err.message, 'error');
    } finally {
      setLoading(false);
    }
  };
  abrirModal('modal-confirm');
}

// ============================================================
//  ATIVIDADES ENTREGUES — ADMIN
// ============================================================

async function carregarAtividades() {
  const container = document.getElementById('atividades-container');
  const resumoEl  = document.getElementById('atividades-resumo');
  if (!container) return;
  container.innerHTML = '<div class="table-loading">Carregando atividades...</div>';

  try {
    // Popular select de alunos no filtro
    const selAluno = document.getElementById('filtro-atividades-aluno');
    if (selAluno && selAluno.options.length <= 1) {
      const { data: alunos } = await db.from('usuarios').select('id, nome').eq('role', 'aluno').order('nome');
      (alunos || []).forEach(a => {
        const opt = document.createElement('option');
        opt.value = a.id;
        opt.textContent = a.nome;
        selAluno.appendChild(opt);
      });
    }

    const filtroAlunoId = selAluno?.value || '';
    const filtroStatus  = document.getElementById('filtro-atividades-status')?.value || '';

    let query = db.from('cronogramas').select('*, aluno:aluno_id(nome, avatar_url)').order('aluno_id');
    if (filtroAlunoId) query = query.eq('aluno_id', filtroAlunoId);
    if (filtroStatus === 'entregues') query = query.eq('concluido', true);
    if (filtroStatus === 'pendentes') query = query.eq('concluido', false);

    const { data, error } = await query;
    if (error) throw error;

    const todas    = data || [];
    const entregues = todas.filter(t => t.concluido);
    const pendentes = todas.filter(t => !t.concluido);

    // Resumo
    if (resumoEl) {
      resumoEl.innerHTML = `
        <div class="ativ-resumo-item ativ-res-green">
          <strong>${entregues.length}</strong> entregues
        </div>
        <div class="ativ-resumo-item ativ-res-yellow">
          <strong>${pendentes.length}</strong> pendentes
        </div>
        <div class="ativ-resumo-item ativ-res-gray">
          <strong>${todas.length}</strong> total
        </div>`;
    }

    if (!todas.length) {
      container.innerHTML = '<div class="empty-state"><p>Nenhuma atividade encontrada.</p></div>';
      return;
    }

    // Agrupar por aluno
    const porAluno = {};
    todas.forEach(t => {
      const id = t.aluno_id;
      if (!porAluno[id]) porAluno[id] = { nome: t.aluno?.nome || '—', avatar: t.aluno?.avatar_url, tarefas: [] };
      porAluno[id].tarefas.push(t);
    });

    container.innerHTML = Object.values(porAluno).map(grupo => {
      const entg = grupo.tarefas.filter(t => t.concluido).length;
      const pct  = grupo.tarefas.length > 0 ? Math.round((entg / grupo.tarefas.length) * 100) : 0;
      return `
        <div class="ativ-aluno-grupo">
          <div class="ativ-aluno-header">
            ${renderAvatar(grupo.nome, grupo.avatar, 'aluno-cell-avatar')}
            <span class="ativ-aluno-nome">${escapeHtml(grupo.nome)}</span>
            <span class="ativ-prog-label">${entg}/${grupo.tarefas.length} entregues (${pct}%)</span>
            <div class="ativ-prog-bar"><div class="ativ-prog-fill" style="width:${pct}%"></div></div>
          </div>
          <div class="ativ-tarefas-lista">
            ${grupo.tarefas.map(t => `
              <div class="ativ-tarefa-item ${t.concluido ? 'entregue' : 'pendente'}">
                <div class="ativ-tarefa-status">
                  ${t.concluido
                    ? `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="20 6 9 17 4 12"/></svg>`
                    : `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`}
                </div>
                <div class="ativ-tarefa-info">
                  <span class="ativ-tarefa-nome">${escapeHtml(t.tarefa)}</span>
                  <span class="ativ-tarefa-dia">${escapeHtml(t.dia_semana)}</span>
                </div>
                ${t.concluido && t.foto_url ? `
                  <a href="${escapeHtml(t.foto_url)}" target="_blank" download class="btn btn-sm btn-outline ativ-btn-download" title="Baixar evidência">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                    Evidência
                  </a>` : ''}
              </div>`).join('')}
          </div>
        </div>`;
    }).join('');
  } catch (err) {
    toast('Erro ao carregar atividades: ' + err.message, 'error');
    container.innerHTML = '<div class="empty-state"><p>Erro ao carregar.</p></div>';
  }
}

// ============================================================
//  ATIVIDADES ANEXADAS — PROFESSOR ENVIA / ALUNO VISUALIZA
// ============================================================

async function popularSelectAlunosProfessor() {
  const sel = document.getElementById('prof-ativ-aluno');
  if (!sel || sel.options.length > 1) return;
  const { data } = await db.from('usuarios').select('id, nome').eq('role', 'aluno').order('nome');
  (data || []).forEach(a => {
    const opt = document.createElement('option');
    opt.value = a.id;
    opt.textContent = a.nome;
    sel.appendChild(opt);
  });
}

document.addEventListener('DOMContentLoaded', () => {
  const arquivoInput = document.getElementById('prof-ativ-arquivo');
  if (arquivoInput) {
    arquivoInput.addEventListener('change', (e) => {
      const preview = document.getElementById('prof-ativ-preview');
      const img     = document.getElementById('prof-ativ-img');
      const file    = e.target.files?.[0];
      if (file && file.type.startsWith('image/')) {
        const reader = new FileReader();
        reader.onload = ev => { img.src = ev.target.result; preview.classList.remove('hidden'); };
        reader.readAsDataURL(file);
      } else {
        preview.classList.add('hidden');
      }
    });
  }
});

async function enviarAtividadeProfessor() {
  const alunoId   = document.getElementById('prof-ativ-aluno')?.value;
  const titulo    = document.getElementById('prof-ativ-titulo')?.value.trim();
  const descricao = document.getElementById('prof-ativ-descricao')?.value.trim();
  const fileInput = document.getElementById('prof-ativ-arquivo');

  if (!alunoId)  { toast('Selecione um aluno.', 'warning'); return; }
  if (!titulo)   { toast('Informe o título da atividade.', 'warning'); return; }
  if (!fileInput?.files?.length) { toast('Selecione um arquivo para enviar.', 'warning'); return; }

  setLoading(true);
  try {
    const file     = fileInput.files[0];
    const safeName = file.name.replace(/[^a-zA-Z0-9.\-_]/g, '');
    const filePath = `atividades/${currentProfile.id}/${Date.now()}_${safeName}`;

    const { error: uploadErr } = await db.storage.from('evidencias').upload(filePath, file);
    if (uploadErr) throw new Error('Erro no upload: ' + uploadErr.message);

    const { data: pubData } = db.storage.from('evidencias').getPublicUrl(filePath);
    const fileUrl = pubData.publicUrl;

    const { error } = await db.from('atividades_professor').insert({
      professor_id: currentProfile.id,
      aluno_id    : alunoId,
      titulo,
      descricao   : descricao || null,
      arquivo_url : fileUrl,
      created_at  : new Date().toISOString()
    });
    if (error) throw error;

    toast('Atividade enviada com sucesso!', 'success');
    document.getElementById('prof-ativ-titulo').value    = '';
    document.getElementById('prof-ativ-descricao').value = '';
    document.getElementById('prof-ativ-arquivo').value   = '';
    document.getElementById('prof-ativ-preview').classList.add('hidden');
    document.getElementById('prof-ativ-aluno').value     = '';
    carregarAtividadesEnviadasProfessor();
  } catch (err) {
    toast('Erro ao enviar atividade: ' + err.message, 'error');
  } finally {
    setLoading(false);
  }
}

async function carregarAtividadesEnviadasProfessor() {
  const container = document.getElementById('prof-atividades-enviadas');
  if (!container) return;
  container.innerHTML = '<div class="table-loading">Carregando...</div>';
  try {
    const { data, error } = await db
      .from('atividades_professor')
      .select('*, aluno:aluno_id(nome)')
      .eq('professor_id', currentProfile.id)
      .order('created_at', { ascending: false });
    if (error) throw error;

    if (!data || data.length === 0) {
      container.innerHTML = '<div class="empty-state"><p>Nenhuma atividade enviada ainda.</p></div>';
      return;
    }
    container.innerHTML = data.map(a => renderAtividadeCard(a, true)).join('');
  } catch (err) {
    toast('Erro ao carregar atividades: ' + err.message, 'error');
  }
}

async function carregarAtividadesAluno() {
  const container = document.getElementById('aluno-atividades-container');
  if (!container) return;
  container.innerHTML = '<div class="table-loading">Carregando atividades...</div>';
  try {
    const { data, error } = await db
      .from('atividades_professor')
      .select('*, professor:professor_id(nome)')
      .eq('aluno_id', currentProfile.id)
      .order('created_at', { ascending: false });
    if (error) throw error;

    if (!data || data.length === 0) {
      container.innerHTML = `<div class="empty-state">
        <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
          <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/>
        </svg>
        <p>Nenhuma atividade recebida ainda.</p>
      </div>`;
      return;
    }
    container.innerHTML = data.map(a => renderAtividadeCard(a, false)).join('');
  } catch (err) {
    toast('Erro ao carregar atividades: ' + err.message, 'error');
  }
}

function renderAtividadeCard(a, isProfView) {
  const dataFmt = formatarData(a.created_at);
  const isImg   = a.arquivo_url && /\.(jpg|jpeg|png|gif|webp)(\?|$)/i.test(a.arquivo_url);
  const remetente = isProfView
    ? `Para: <strong>${escapeHtml(a.aluno?.nome || '—')}</strong>`
    : `De: <strong>Prof. ${escapeHtml(a.professor?.nome || '—')}</strong>`;

  return `
    <div class="ativ-card">
      <div class="ativ-card-header">
        <div>
          <div class="ativ-card-titulo">${escapeHtml(a.titulo)}</div>
          <div class="ativ-card-meta">${remetente} &nbsp;·&nbsp; ${dataFmt}</div>
          ${a.descricao ? `<div class="ativ-card-desc">${escapeHtml(a.descricao)}</div>` : ''}
        </div>
      </div>
      ${a.arquivo_url ? `
        <div class="ativ-card-arquivo">
          ${isImg ? `
            <img src="${escapeHtml(a.arquivo_url)}" alt="Atividade" class="ativ-img-preview"
              onclick="window.open('${escapeHtml(a.arquivo_url)}','_blank')" />` : ''}
          <a href="${escapeHtml(a.arquivo_url)}" target="_blank" download
            class="btn btn-sm btn-outline ativ-btn-download">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
              <polyline points="7 10 12 15 17 10"/>
              <line x1="12" y1="15" x2="12" y2="3"/>
            </svg>
            Baixar / Salvar no Dispositivo
          </a>
        </div>` : ''}
    </div>`;
}



const SUPABASE_DASH_URL = 'https://xsljhzvutzffbpsaovcu.supabase.co/';
const SUPABASE_DASH_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhzbGpoenZ1dHpmZmJwc2FvdmN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzA2NjAxNTMsImV4cCI6MjA4NjIzNjE1M30.vjOgpvmogdc_hLi3RzbbILzMUjT29o3hKEUoB5-ZbRw';
const dbDash = supabase.createClient(SUPABASE_DASH_URL, SUPABASE_DASH_KEY);

let dadosDesempenho = { perfis: [], desempenho: [] };
let chartDesempModal = null;
let chartDesempMain  = null;

async function carregarDesempenho() {
  try {
    const filtroTempo = document.getElementById('filtro-tempo')?.value || '30';
    document.getElementById('alunos-grid').innerHTML = '<p style="color:var(--gray-400)">Sincronizando dados...</p>';

    const [resPerfis, resDesempenho] = await Promise.all([
      dbDash.from('perfis').select('*').order('nome'),
      dbDash.from('desempenho').select('*, questoes(disciplina)')
    ]);

    if (resPerfis.error) throw resPerfis.error;
    if (resDesempenho.error) throw resDesempenho.error;

    let perfis     = resPerfis.data    || [];
    let desempenho = resDesempenho.data || [];

    if (filtroTempo !== 'all') {
      const limite = new Date();
      limite.setDate(limite.getDate() - parseInt(filtroTempo));
      desempenho = desempenho.filter(d => new Date(d.data_resposta) >= limite);
    }

    dadosDesempenho = { perfis, desempenho };
    renderizarCardsDesempenho(perfis, desempenho);
    renderizarGraficoTurmaDesempenho(desempenho);
  } catch (err) {
    toast('Erro ao carregar desempenho: ' + err.message, 'error');
    document.getElementById('alunos-grid').innerHTML = '<p style="color:var(--gray-400)">Erro ao carregar.</p>';
  }
}

function renderizarCardsDesempenho(perfis, desempenho) {
  const grid = document.getElementById('alunos-grid');
  grid.innerHTML = '';

  if (!perfis.length) {
    grid.innerHTML = '<p style="color:var(--gray-400)">Nenhum aluno encontrado.</p>';
    return;
  }

  perfis.forEach(aluno => {
    const historico = desempenho.filter(d => d.aluno_id === aluno.id);
    const total     = historico.length;
    const acertos   = historico.filter(x => x.acertou).length;
    const taxa      = total > 0 ? Math.round((acertos / total) * 100) : 0;
    const taxaColor = taxa >= 60 ? 'var(--green-400, #4ade80)' : 'var(--red-400, #f87171)';

    const card = document.createElement('div');
    card.className = 'kpi-card';
    card.style.cssText = 'cursor:pointer;transition:all 0.2s';
    card.innerHTML = `
      <div onclick="abrirDetalhesDesempenho('${escapeHtml(aluno.id)}')" style="width:100%">
        <div style="margin-bottom:12px">
          <div style="font-weight:600;font-size:1rem;color:var(--gray-100)">${escapeHtml(aluno.nome || 'Sem Nome')}</div>
          <div style="font-size:0.8rem;color:var(--gray-400);margin-top:2px">${escapeHtml(aluno.email || '')}</div>
        </div>
        <div style="display:flex;justify-content:space-between;background:var(--gray-800);padding:10px 14px;border-radius:10px">
          <div style="text-align:center">
            <div style="font-size:0.65rem;color:var(--gray-400);text-transform:uppercase;font-weight:700;margin-bottom:4px">Questões</div>
            <div style="font-weight:700;color:var(--gray-100)">${total}</div>
          </div>
          <div style="text-align:center">
            <div style="font-size:0.65rem;color:var(--gray-400);text-transform:uppercase;font-weight:700;margin-bottom:4px">Acerto</div>
            <div style="font-weight:700;color:${taxaColor}">${taxa}%</div>
          </div>
        </div>
      </div>`;
    grid.appendChild(card);
  });
}

function renderizarGraficoTurmaDesempenho(desempenho) {
  const canvas = document.getElementById('main-turma-chart');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (chartDesempMain) chartDesempMain.destroy();

  const stats = {};
  desempenho.forEach(d => {
    const disc = d.questoes?.disciplina || 'Outras';
    if (!stats[disc]) stats[disc] = { t: 0, a: 0 };
    stats[disc].t++;
    if (d.acertou) stats[disc].a++;
  });

  const labels = Object.keys(stats);
  if (!labels.length) return;

  chartDesempMain = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [{
        label: 'Taxa de Acerto por Matéria (%)',
        data : labels.map(k => Math.round((stats[k].a / stats[k].t) * 100)),
        backgroundColor: '#6f4fe3',
        borderRadius: 8
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { labels: { color: '#a0aec0' } } },
      scales: {
        x: { ticks: { color: '#a0aec0' }, grid: { color: '#2d3748' } },
        y: { beginAtZero: true, max: 100, ticks: { color: '#a0aec0' }, grid: { color: '#2d3748' } }
      }
    }
  });
}

function abrirDetalhesDesempenho(alunoId) {
  const aluno = dadosDesempenho.perfis.find(p => p.id === alunoId);
  const h     = dadosDesempenho.desempenho.filter(d => d.aluno_id === alunoId);
  if (!aluno) return;

  document.getElementById('md-nome').textContent  = aluno.nome  || 'Sem nome';
  document.getElementById('md-email').textContent = aluno.email || '—';
  document.getElementById('md-total').textContent = h.length;

  const acertos  = h.filter(x => x.acertou).length;
  const taxa     = h.length > 0 ? Math.round((acertos / h.length) * 100) : 0;
  document.getElementById('md-taxa').textContent  = taxa + '%';

  const tempoMedio = h.length > 0
    ? Math.round(h.reduce((acc, c) => acc + (c.tempo_resposta_segundos || 0), 0) / h.length)
    : 0;
  document.getElementById('md-tempo').textContent = tempoMedio + 's';

  document.getElementById('md-historico-lista').innerHTML = h.slice(-5).reverse().map(item => `
    <div style="display:flex;justify-content:space-between;padding:10px;border-bottom:1px solid var(--gray-700);font-size:0.875rem">
      <span style="color:var(--gray-300)">${escapeHtml(item.questoes?.disciplina || 'Questão')}</span>
      <b style="color:${item.acertou ? 'var(--green-400,#4ade80)' : 'var(--red-400,#f87171)'}">${item.acertou ? 'Acertou' : 'Errou'}</b>
    </div>`).join('');

  renderizarHeatmapDesempenho(h);
  renderizarGraficoModalDesempenho(h);

  document.getElementById('modal-desemp-aluno').classList.remove('hidden');
}

function fecharModalDesempenho() {
  document.getElementById('modal-desemp-aluno').classList.add('hidden');
}

function renderizarHeatmapDesempenho(historico) {
  const container = document.getElementById('md-heatmap');
  container.innerHTML = '';
  const hoje = new Date();
  const statsDias = {};

  for (let i = 27; i >= 0; i--) {
    const d = new Date();
    d.setDate(hoje.getDate() - i);
    statsDias[d.toLocaleDateString()] = 0;
  }
  historico.forEach(item => {
    const ds = new Date(item.data_resposta).toLocaleDateString();
    if (statsDias[ds] !== undefined) statsDias[ds]++;
  });

  const colors = ['#2d3748', '#c4b5fd', '#8b5cf6', '#6f4fe3', '#4a2fb3'];
  Object.entries(statsDias).forEach(([data, qtd]) => {
    let level = 0;
    if (qtd > 0) level = 1;
    if (qtd > 5) level = 2;
    if (qtd > 10) level = 3;
    if (qtd > 20) level = 4;
    const div = document.createElement('div');
    div.style.cssText = `width:28px;height:28px;border-radius:4px;background:${colors[level]};cursor:help;position:relative;flex-shrink:0`;
    div.title = `${data}: ${qtd} questões`;
    container.appendChild(div);
  });
}

function renderizarGraficoModalDesempenho(historico) {
  const canvas = document.getElementById('md-chart-pie');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (chartDesempModal) chartDesempModal.destroy();

  const acertos = historico.filter(x => x.acertou).length;
  const erros   = historico.length - acertos;

  chartDesempModal = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels  : ['Acertos', 'Erros'],
      datasets: [{ data: [acertos, erros], backgroundColor: ['#00c8a8', '#ff4d4d'] }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { labels: { color: '#a0aec0' } } }
    }
  });
}

function abrirModalUsuarioDesempenho(alunoId = null) {
  const form = document.getElementById('form-usuario-desemp');
  form.reset();
  document.getElementById('ud-id').value = '';
  document.getElementById('ud-titulo').textContent = 'Adicionar Usuário';
  document.getElementById('ud-btn-deletar').style.display = 'none';
  document.getElementById('ud-senha-container').style.display = 'block';

  if (alunoId) {
    const user = dadosDesempenho.perfis.find(p => p.id === alunoId);
    if (!user) return;
    document.getElementById('ud-id').value    = user.id;
    document.getElementById('ud-nome').value  = user.nome  || '';
    document.getElementById('ud-email').value = user.email || '';
    document.getElementById('ud-role').value  = user.role  || 'aluno';
    document.getElementById('ud-titulo').textContent = 'Editar Usuário';
    document.getElementById('ud-btn-deletar').style.display = 'inline-flex';
    document.getElementById('ud-senha-container').style.display = 'none';
  }

  document.getElementById('modal-usuario-desemp').classList.remove('hidden');
}

function fecharModalUsuarioDesempenho() {
  document.getElementById('modal-usuario-desemp').classList.add('hidden');
}

async function salvarUsuarioDesempenho(event) {
  event.preventDefault();
  const id    = document.getElementById('ud-id').value;
  const nome  = document.getElementById('ud-nome').value;
  const email = document.getElementById('ud-email').value;
  const role  = document.getElementById('ud-role').value;
  const senha = document.getElementById('ud-senha').value;

  setLoading(true);
  try {
    if (id) {
      const { error } = await dbDash.from('perfis').update({ nome, email, role }).eq('id', id);
      if (error) throw error;
      toast('Usuário atualizado!', 'success');
    } else {
      if (!senha || senha.length < 6) { toast('Senha deve ter mínimo 6 caracteres.', 'warning'); return; }
      const { data: authData, error: authError } = await dbDash.auth.signUp({
        email, password: senha, options: { data: { nome_completo: nome } }
      });
      if (authError) throw authError;
      const { error: perfilError } = await dbDash.from('perfis').insert([{
        id: authData.user.id, nome, email, role
      }]);
      if (perfilError) throw perfilError;
      toast('Usuário criado com sucesso!', 'success');
    }
    fecharModalUsuarioDesempenho();
    carregarDesempenho();
  } catch (err) {
    toast('Erro: ' + err.message, 'error');
  } finally {
    setLoading(false);
  }
}

async function deletarUsuarioDesempenho() {
  const id = document.getElementById('ud-id').value;
  document.getElementById('confirm-message').textContent = 'Deseja realmente excluir este usuário do desempenho?';
  confirmCallback = async () => {
    setLoading(true);
    try {
      const { error } = await dbDash.from('perfis').delete().eq('id', id);
      if (error) throw error;
      toast('Usuário removido.', 'success');
      fecharModalUsuarioDesempenho();
      carregarDesempenho();
    } catch (err) {
      toast('Erro ao deletar: ' + err.message, 'error');
    } finally {
      setLoading(false);
    }
  };
  fecharModalUsuarioDesempenho();
  abrirModal('modal-confirm');
}

// ============================================================
//  LÓGICA DO PROFESSOR
// ============================================================

function inicializarProfessor() {
  mostrarView('professor');

  if (professorInitialized) {
    atualizarInfoProfessor();
    professorGoTo('proximas');
    return;
  }
  professorInitialized = true;

  atualizarInfoProfessor();

  document.querySelectorAll('[data-prof-section]').forEach(item => {
    item.addEventListener('click', () => professorGoTo(item.dataset.profSection));
  });

  document.getElementById('professor-back-login').addEventListener('click', fazerLogout);

  professorGoTo('proximas');
}

function atualizarInfoProfessor() {
  document.getElementById('professor-name').textContent = currentProfile.nome || 'Professor';
  const profAvatar = document.getElementById('professor-avatar');
  if (currentProfile.avatar_url) {
    profAvatar.innerHTML = `<img src="${escapeHtml(currentProfile.avatar_url)}" alt="Avatar" onerror="this.parentElement.textContent='${escapeHtml(iniciais(currentProfile.nome))}'" />`;
  } else {
    profAvatar.textContent = iniciais(currentProfile.nome);
  }
}

function professorGoTo(section) {
  document.querySelectorAll('[data-prof-section]').forEach(item => {
    item.classList.toggle('active', item.dataset.profSection === section);
  });
  document.querySelectorAll('#view-professor .aluno-section').forEach(sec => {
    const isActive = sec.id === `prof-section-${section}`;
    sec.classList.toggle('active', isActive);
    sec.classList.toggle('hidden', !isActive);
  });

  switch (section) {
    case 'proximas'         : carregarAulasProfessor(true);           break;
    case 'historico'        : carregarAulasProfessor(false);          break;
    case 'enviar-atividade' :
      popularSelectAlunosProfessor();
      carregarAtividadesEnviadasProfessor();
      break;
  }
}

async function carregarAulasProfessor(proximas) {
  const divId = proximas ? 'prof-aulas-proximas' : 'prof-aulas-historico';
  const div = document.getElementById(divId);
  div.innerHTML = '<div class="table-loading">Carregando aulas...</div>';

  try {
    const agora = new Date();
    let query = db
      .from('agenda_meet')
      .select('*, aluno:aluno_id(nome, avatar_url)')
      .eq('professor_id', currentProfile.id)
      .order('data_aula', { ascending: proximas });

    if (proximas) {
      query = query.gte('data_aula', agora.toISOString());
    } else {
      query = query.lt('data_aula', agora.toISOString());
    }

    const { data, error } = await query;
    if (error) throw error;

    if (!data || data.length === 0) {
      div.innerHTML = `<div class="empty-state">
        <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
          <rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>
        </svg>
        <p>${proximas ? 'Nenhuma aula agendada.' : 'Sem aulas anteriores.'}</p>
      </div>`;
      return;
    }

    div.innerHTML = data.map(a => {
      const dt   = new Date(a.data_aula);
      const dia  = dt.getDate().toString().padStart(2, '0');
      const mes  = dt.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '');
      const hora = dt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      const diaSemana = dt.toLocaleDateString('pt-BR', { weekday: 'long' });
      return `
        <div class="aula-card">
          <div class="aula-date">
            <span class="aula-day">${dia}</span>
            <span class="aula-month">${escapeHtml(mes)}</span>
          </div>
          <div class="aula-info">
            <div class="aula-professor" style="display:flex;align-items:center;gap:8px">
              ${renderAvatar(a.aluno?.nome, a.aluno?.avatar_url, 'aluno-cell-avatar')}
              <span>Aluno: <strong>${escapeHtml(a.aluno?.nome || '—')}</strong></span>
            </div>
            <div class="aula-conteudo">${escapeHtml(a.conteudo_programado || 'Aula sem descrição')}</div>
            <div class="aula-hora">&#128336; ${hora} &nbsp;·&nbsp; ${escapeHtml(diaSemana)}</div>
          </div>
          ${a.link_meet ? `
            <a href="${escapeHtml(a.link_meet)}" target="_blank" rel="noopener" class="btn btn-primary btn-sm">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
              Entrar
            </a>` : ''}
        </div>`;
    }).join('');
  } catch (err) {
    toast('Erro ao carregar aulas: ' + err.message, 'error');
  }
}

// ============================================================
//  LÓGICA DO ALUNO
// ============================================================

function inicializarAluno() {
  mostrarView('aluno');

  // FIX #1: evita duplo registro de event listeners
  if (alunoInitialized) {
    atualizarInfoAluno();
    alunoGoTo('meu-cronograma');
    return;
  }
  alunoInitialized = true;

  atualizarInfoAluno();

  document.querySelectorAll('.aluno-nav-item').forEach(item => {
    item.addEventListener('click', () => alunoGoTo(item.dataset.alunoSection));
  });

  document.getElementById('aluno-logout').addEventListener('click', fazerLogout);

  document.querySelectorAll('[data-close]').forEach(btn => {
    btn.addEventListener('click', () => fecharModal(btn.dataset.close));
  });
  document.querySelectorAll('.modal-overlay').forEach(overlay => {
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) fecharModal(overlay.id);
    });
  });

  document.getElementById('evidencia-file').addEventListener('change', previewEvidencia);
  document.getElementById('btn-salvar-evidencia').addEventListener('click', salvarEvidenciaAluno);

  alunoGoTo('meu-cronograma');
}

function atualizarInfoAluno() {
  document.getElementById('aluno-name').textContent = currentProfile.nome || 'Aluno';
  const alunoAvatar = document.getElementById('aluno-avatar');
  if (currentProfile.avatar_url) {
    alunoAvatar.innerHTML = `<img src="${escapeHtml(currentProfile.avatar_url)}" alt="Avatar" onerror="this.parentElement.textContent='${escapeHtml(iniciais(currentProfile.nome))}'" />`;
  } else {
    alunoAvatar.textContent = iniciais(currentProfile.nome);
  }
}

function alunoGoTo(section) {
  document.querySelectorAll('.aluno-nav-item').forEach(item => {
    item.classList.toggle('active', item.dataset.alunoSection === section);
  });
  document.querySelectorAll('.aluno-section').forEach(sec => {
    const isActive = sec.id === `aluno-section-${section}`;
    sec.classList.toggle('active', isActive);
    sec.classList.toggle('hidden', !isActive);
  });

  switch (section) {
    case 'meu-cronograma'      : carregarCronogramaAluno(); break;
    case 'minha-agenda'        : carregarAgendaAluno();     break;
    case 'meu-financeiro'      : carregarFinanceiroAluno(); break;
    case 'atividades-anexadas' : carregarAtividadesAluno(); break;
  }
}

async function carregarCronogramaAluno() {
  const container = document.getElementById('aluno-cronograma-container');
  container.innerHTML = '<div class="table-loading">Carregando cronograma...</div>';
  try {
    const { data, error } = await db
      .from('cronogramas').select('*').eq('aluno_id', currentProfile.id).order('dia_semana');
    if (error) throw error;

    const porDia = {};
    DIAS_ORDEM.forEach(d => { porDia[d] = []; });
    (data || []).forEach(t => {
      if (porDia[t.dia_semana]) porDia[t.dia_semana].push(t);
      else porDia[t.dia_semana] = [t];
    });

    const diasComTarefas = DIAS_ORDEM.filter(d => porDia[d].length > 0);

    if (!diasComTarefas.length) {
      container.innerHTML = `<div class="empty-state">
        <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
          <rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>
        </svg>
        <p>Nenhuma tarefa cadastrada ainda.</p>
      </div>`;
      return;
    }

    container.innerHTML = diasComTarefas.map(dia => {
      const tarefas   = porDia[dia];
      const concluidas = tarefas.filter(t => t.concluido).length;
      return `
        <div class="dia-card-aluno">
          <div class="dia-header-aluno">
            <span>${escapeHtml(dia)}</span>
            <span class="dia-badge-count">${concluidas}/${tarefas.length}</span>
          </div>
          <div class="dia-tarefas-aluno">
            ${tarefas.map(t => `
              <div class="tarefa-aluno ${t.concluido ? 'concluida' : ''}"
                data-id="${escapeHtml(t.id)}"
                data-concluido="${t.concluido}"
                onclick="clicarTarefaAluno(this.dataset.id, this.dataset.concluido === 'true')">
                <div class="tarefa-check-aluno">
                  ${t.concluido ? `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="20 6 9 17 4 12"/></svg>` : ''}
                </div>
                <div class="tarefa-body">
                  <div class="tarefa-texto">${escapeHtml(t.tarefa)}</div>
                  ${t.concluido ? `
                    <div class="tarefa-aluno-evidencia">
                      ${t.foto_url ? `<img src="${escapeHtml(t.foto_url)}" alt="Evidência" onclick="event.stopPropagation();window.open('${escapeHtml(t.foto_url)}','_blank')" />` : ''}
                      <span class="evidencia-label">&#10003; Concluída</span>
                    </div>` : ''}
                </div>
              </div>`).join('')}
          </div>
        </div>`;
    }).join('');
  } catch (err) {
    toast('Erro ao carregar cronograma: ' + err.message, 'error');
    container.innerHTML = '<div class="empty-state"><p>Erro ao carregar.</p></div>';
  }
}

function clicarTarefaAluno(tarefaId, jaConcluida) {
  if (jaConcluida) return;
  document.getElementById('evidencia-tarefa-id').value = tarefaId;
  document.getElementById('evidencia-file').value      = '';
  document.getElementById('evidencia-preview').classList.add('hidden');
  abrirModal('modal-evidencia');
}

/**
 * Upload de foto de evidência para o Supabase Storage e marca tarefa concluída.
 * Bucket: "evidencias" (crie no painel do Supabase com acesso público).
 */
async function salvarEvidenciaAluno() {
  const tarefaId  = document.getElementById('evidencia-tarefa-id').value;
  const fileInput = document.getElementById('evidencia-file');

  setLoading(true);
  try {
    let fotoUrl = null;

    if (fileInput.files && fileInput.files.length > 0) {
      const file     = fileInput.files[0];
      const safeName = file.name.replace(/[^a-zA-Z0-9.\-_]/g, '');
      const filePath = `${currentProfile.id}/${Date.now()}_${safeName}`;

      const { error: uploadErr } = await db.storage.from('evidencias').upload(filePath, file);
      if (uploadErr) throw new Error('Erro no upload da evidência: ' + uploadErr.message);

      const { data: pubData } = db.storage.from('evidencias').getPublicUrl(filePath);
      fotoUrl = pubData.publicUrl;
    }

    const { error } = await db
      .from('cronogramas')
      .update({ concluido: true, foto_url: fotoUrl, updated_at: new Date().toISOString() })
      .eq('id', tarefaId);
    if (error) throw error;

    toast('Tarefa marcada como concluída!', 'success');
    fecharModal('modal-evidencia');
    carregarCronogramaAluno();
  } catch (err) {
    toast('Erro ao atualizar tarefa: ' + err.message, 'error');
  } finally {
    setLoading(false);
  }
}

async function carregarAgendaAluno() {
  const divProximas = document.getElementById('aluno-agenda-proximas');
  const divPassadas = document.getElementById('aluno-agenda-passadas');
  divProximas.innerHTML = '<div class="table-loading">Carregando aulas...</div>';
  divPassadas.innerHTML = '';

  try {
    const { data, error } = await db
      .from('agenda_meet')
      .select('*, professor:professor_id(nome)')
      .eq('aluno_id', currentProfile.id)
      .order('data_aula', { ascending: false });
    if (error) throw error;

    const agora    = new Date();
    const proximas = (data || []).filter(a => new Date(a.data_aula) >= agora);
    const passadas = (data || []).filter(a => new Date(a.data_aula) < agora);

    const renderAulaCard = (a) => {
      const dt   = new Date(a.data_aula);
      const dia  = dt.getDate().toString().padStart(2, '0');
      const mes  = dt.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '');
      const hora = dt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      return `
        <div class="aula-card">
          <div class="aula-date">
            <span class="aula-day">${dia}</span>
            <span class="aula-month">${escapeHtml(mes)}</span>
          </div>
          <div class="aula-info">
            <div class="aula-professor">Prof. ${escapeHtml(a.professor?.nome || '—')}</div>
            <div class="aula-conteudo">${escapeHtml(a.conteudo_programado || 'Aula sem descrição')}</div>
            <div class="aula-hora">&#128336; ${hora}</div>
          </div>
          ${a.link_meet ? `
            <a href="${escapeHtml(a.link_meet)}" target="_blank" rel="noopener" class="btn btn-primary btn-sm">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
              Entrar
            </a>` : ''}
        </div>`;
    };

    if (proximas.length === 0) {
      divProximas.innerHTML = `<div class="empty-state">
        <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
          <rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>
        </svg>
        <p>Nenhuma aula agendada.</p>
      </div>`;
    } else {
      divProximas.innerHTML = proximas.map(renderAulaCard).join('');
    }

    divPassadas.innerHTML = passadas.length
      ? passadas.map(renderAulaCard).join('')
      : '<p class="list-empty-state">Sem aulas anteriores.</p>';

  } catch (err) {
    toast('Erro ao carregar aulas: ' + err.message, 'error');
  }
}

async function carregarFinanceiroAluno() {
  const container = document.getElementById('aluno-financeiro-container');
  container.innerHTML = '<div class="table-loading">Carregando cobranças...</div>';
  try {
    await verificarVencimentos();
    const { data, error } = await db
      .from('financeiro').select('*').eq('aluno_id', currentProfile.id)
      .order('data_vencimento', { ascending: false });
    if (error) throw error;

    if (!data || data.length === 0) {
      container.innerHTML = `<div class="empty-state">
        <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
          <line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>
        </svg>
        <p>Nenhuma cobrança encontrada.</p>
      </div>`;
      return;
    }

    container.innerHTML = data.map(c => `
      <div class="cobranca-card">
        <div class="cobranca-valor">${formatarValor(c.valor)}</div>
        <div class="cobranca-info">
          <div class="cobranca-vencimento">Vencimento: ${formatarData(c.data_vencimento)}</div>
        </div>
        <span class="badge badge-${escapeHtml(c.status)}">${escapeHtml(c.status)}</span>
      </div>`).join('');
  } catch (err) {
    toast('Erro ao carregar cobranças: ' + err.message, 'error');
  }
}

// ============================================================
//  HOOKS DE NOTIFICAÇÃO (pré-prontos — configure os endpoints)
// ============================================================

/**
 * Envia resumo do dashboard por e-mail para os administradores.
 * Configure a URL do seu webhook (ex.: n8n, Zapier, Make, ou Edge Function).
 */
// async function notificarAdminDashboard({ aulasHoje, pendentes, vencidos }) {
//   try {
//     await fetch('https://SEU_WEBHOOK_URL/admin-resumo', {
//       method: 'POST',
//       headers: { 'Content-Type': 'application/json' },
//       body: JSON.stringify({ aulasHoje, pendentes, vencidos, data: new Date().toISOString() })
//     });
//   } catch (err) {
//     console.warn('Falha ao enviar notificação ao admin:', err);
//   }
// }

/**
 * Notifica o professor por e-mail e WhatsApp quando uma nova aula é agendada.
 * Configure a URL do seu webhook e o número de WhatsApp do professor.
 */
// async function notificarProfessorNovaAula(payload, professorId) {
//   try {
//     // Busca dados de contato do professor
//     const { data: prof } = await db.from('usuarios').select('nome, email').eq('id', professorId).single();
//     await fetch('https://SEU_WEBHOOK_URL/nova-aula-professor', {
//       method: 'POST',
//       headers: { 'Content-Type': 'application/json' },
//       body: JSON.stringify({
//         professor: prof,
//         data_aula: payload.data_aula,
//         conteudo : payload.conteudo_programado,
//         link_meet: payload.link_meet
//       })
//     });
//   } catch (err) {
//     console.warn('Falha ao notificar professor:', err);
//   }
// }

// ============================================================
//  RECUPERAÇÃO DE ESTADO (bfcache / visibilitychange)
// ============================================================

/**
 * Garante que o spinner não fique travado ao voltar com bfcache (botão Voltar do browser).
 */
window.addEventListener('pageshow', (event) => {
  if (event.persisted) {
    setLoading(false);
    document.querySelectorAll('.modal-overlay').forEach(m => m.classList.add('hidden'));
    closeSidebar();
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    const spinner = document.getElementById('global-spinner');
    if (spinner && !spinner.classList.contains('hidden')) setLoading(false);
  }
});

// ============================================================
//  PONTO DE ENTRADA
// ============================================================
document.addEventListener('DOMContentLoaded', init);