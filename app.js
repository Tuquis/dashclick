// ============================================================
//  CONFIGURAÇÃO DO SUPABASE — substitua pelos seus dados
// ============================================================
const SUPABASE_URL = 'https://mqwuicqosmkugoihitxs.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1xd3VpY3Fvc21rdWdvaWhpdHhzIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzUwNjcxNTgsImV4cCI6MjA5MDY0MzE1OH0.r4fXiYPo1yMqUkmSQ9zeylmoHNyLXLCGSKJzjKhZBGo';
// ============================================================

// === INICIALIZAÇÃO DO SUPABASE ===
const { createClient } = supabase;
const db = createClient(SUPABASE_URL, SUPABASE_KEY);

// === ESTADO GLOBAL DA APLICAÇÃO ===
let currentUser = null;    // Usuário autenticado (Supabase Auth)
let currentProfile = null; // Perfil do usuário (tabela usuarios)
let allAlunos = [];        // Cache de alunos para uso nos selects
let allProfessores = [];   // Cache de professores para uso nos selects
let confirmCallback = null;// Callback para modal de confirmação

// ============================================================
//  UTILITÁRIOS GERAIS
// ============================================================

/** Exibe uma notificação toast na tela */
function toast(message, type = 'info', duration = 4000) {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  const icons = {
    success: '✓',
    error: '✕',
    info: 'ℹ',
    warning: '⚠'
  };
  el.innerHTML = `<strong>${icons[type] || 'ℹ'}</strong> ${message}`;
  container.appendChild(el);
  setTimeout(() => {
    el.classList.add('toast-hide');
    setTimeout(() => el.remove(), 280);
  }, duration);
}

/** Mostra/oculta o spinner global */
function setLoading(show) {
  document.getElementById('global-spinner').classList.toggle('hidden', !show);
}

/** Formata uma data ISO para exibição brasileira */
function formatarData(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

/** Formata data e hora */
function formatarDataHora(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleDateString('pt-BR', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit'
  });
}

/** Formata valor em R$ */
function formatarValor(val) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val || 0);
}

/** Retorna a data de hoje no formato YYYY-MM-DD */
function hoje() {
  return new Date().toISOString().split('T')[0];
}

/** Obtém a primeira letra maiúscula de um nome para usar como avatar */
function iniciais(nome) {
  return (nome || '?').charAt(0).toUpperCase();
}

/** Renderiza HTML de avatar (com imagem ou iniciais) */
function renderAvatar(nome, avatarUrl, cls = 'aluno-cell-avatar') {
  if (avatarUrl) {
    return `<div class="${cls}"><img src="${avatarUrl}" alt="${nome}" onerror="this.parentElement.textContent='${iniciais(nome)}'" /></div>`;
  }
  return `<div class="${cls}">${iniciais(nome)}</div>`;
}

/** Abre um modal */
function abrirModal(id) {
  document.getElementById(id).classList.remove('hidden');
}

/** Fecha um modal */
function fecharModal(id) {
  document.getElementById(id).classList.add('hidden');
}

// ============================================================
//  INICIALIZAÇÃO E AUTENTICAÇÃO
// ============================================================

/** Ponto de entrada — verificar sessão ativa ao carregar */
async function init() {
  // Atualiza a data na topbar
  document.getElementById('page-date').textContent = new Date().toLocaleDateString('pt-BR', {
    weekday: 'long', day: '2-digit', month: 'long', year: 'numeric'
  });

  // Verifica sessão existente
  const { data: { session } } = await db.auth.getSession();
  if (session) {
    await carregarPerfil(session.user);
  } else {
    mostrarView('login');
  }

  // Configura listeners de autenticação
  db.auth.onAuthStateChange(async (event, session) => {
    if (event === 'SIGNED_IN' && session) {
      await carregarPerfil(session.user);
    } else if (event === 'SIGNED_OUT') {
      currentUser = null;
      currentProfile = null;
      mostrarView('login');
    }
  });
}

/** Carrega perfil do usuário na tabela usuarios e redireciona */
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
      // Professores veem a view de admin sem gestão de alunos (simplificado)
      inicializarAdmin();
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
  const email = document.getElementById('login-email').value.trim();
  const senha = document.getElementById('login-password').value;
  const btn = document.getElementById('login-btn');
  const btnText = btn.querySelector('.btn-text');
  const btnSpinner = btn.querySelector('.btn-spinner');

  // Estado de carregamento no botão
  btn.disabled = true;
  btnText.classList.add('hidden');
  btnSpinner.classList.remove('hidden');

  try {
    const { error } = await db.auth.signInWithPassword({ email, password: senha });
    if (error) throw error;
    // onAuthStateChange cuida do redirecionamento
  } catch (err) {
    toast('Credenciais inválidas. Tente novamente.', 'error');
  } finally {
    btn.disabled = false;
    btnText.classList.remove('hidden');
    btnSpinner.classList.add('hidden');
  }
});

/** Troca de view principal */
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

// ============================================================
//  LÓGICA DO ADMINISTRADOR
// ============================================================

/** Inicializa o painel do administrador */
function inicializarAdmin() {
  mostrarView('admin');

  // Preenche informações do usuário na sidebar
  document.getElementById('admin-name').textContent = currentProfile.nome || 'Admin';
  const adminAvatar = document.getElementById('admin-avatar');
  if (currentProfile.avatar_url) {
    adminAvatar.innerHTML = `<img src="${currentProfile.avatar_url}" alt="Avatar" onerror="this.parentElement.textContent='${iniciais(currentProfile.nome)}'" />`;
  } else {
    adminAvatar.textContent = iniciais(currentProfile.nome);
  }

  // Configura navegação da sidebar
  document.querySelectorAll('.nav-item').forEach(item => {
    item.addEventListener('click', () => {
      const section = item.dataset.section;
      adminGoTo(section);
    });
  });

  // Botões de logout
  document.getElementById('admin-logout').addEventListener('click', fazerLogout);

  // Sidebar mobile
  document.getElementById('menu-toggle').addEventListener('click', toggleSidebar);
  document.getElementById('sidebar-toggle').addEventListener('click', toggleSidebar);
  document.getElementById('sidebar-overlay').addEventListener('click', toggleSidebar);

  // Fecha modais ao clicar no X ou Cancelar
  document.querySelectorAll('[data-close]').forEach(btn => {
    btn.addEventListener('click', () => fecharModal(btn.dataset.close));
  });

  // Fecha modal ao clicar fora
  document.querySelectorAll('.modal-overlay').forEach(overlay => {
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) fecharModal(overlay.id);
    });
  });

  // Botões de abertura de modais
  document.getElementById('btn-novo-aluno').addEventListener('click', abrirModalNovoAluno);
  document.getElementById('btn-nova-tarefa').addEventListener('click', abrirModalNovaTarefa);
  document.getElementById('btn-novo-agendamento').addEventListener('click', abrirModalNovoAgendamento);
  document.getElementById('btn-nova-cobranca').addEventListener('click', abrirModalNovaCobranca);

  // Submit de formulários
  document.getElementById('form-aluno').addEventListener('submit', salvarAluno);
  document.getElementById('form-tarefa').addEventListener('submit', salvarTarefa);
  document.getElementById('form-agendamento').addEventListener('submit', salvarAgendamento);
  document.getElementById('form-cobranca').addEventListener('submit', salvarCobranca);

  // Seleção de aluno no cronograma
  document.getElementById('select-aluno-cronograma').addEventListener('change', async (e) => {
    const alunoId = e.target.value;
    document.getElementById('btn-nova-tarefa').disabled = !alunoId;
    if (alunoId) await carregarCronogramaAdmin(alunoId);
    else document.getElementById('cronograma-container').innerHTML = `
      <div class="empty-state">
        <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>
        <p>Selecione um aluno para ver o cronograma</p>
      </div>`;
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

  // Preview de evidência no modal
  document.getElementById('evidencia-file').addEventListener('change', (e) => {
    const preview = document.getElementById('evidencia-preview');
    const img = document.getElementById('evidencia-img');
    if (e.target.files && e.target.files[0]) {
      const reader = new FileReader();
      reader.onload = function(evt) {
        img.src = evt.target.result;
        preview.classList.remove('hidden');
      };
      reader.readAsDataURL(e.target.files[0]);
    } else {
      preview.classList.add('hidden');
    }
  });

  // Carrega o dashboard inicial
  adminGoTo('dashboard');
}

/** Navega entre seções do admin */
function adminGoTo(section) {
  // Atualiza nav ativa
  document.querySelectorAll('.nav-item').forEach(item => {
    item.classList.toggle('active', item.dataset.section === section);
  });

  // Atualiza seções visíveis
  document.querySelectorAll('.content-section').forEach(sec => {
    const isActive = sec.id === `section-${section}`;
    sec.classList.toggle('active', isActive);
    sec.classList.toggle('hidden', !isActive);
  });

  // Atualiza título da página
  const titulos = {
    dashboard: 'Dashboard',
    alunos: 'Gestão de Alunos',
    cronograma: 'Cronograma',
    agenda: 'Agenda Meet',
    financeiro: 'Financeiro'
  };
  document.getElementById('page-title').textContent = titulos[section] || section;

  // Fecha sidebar mobile
  closeSidebar();

  // Carrega dados da seção
  switch (section) {
    case 'dashboard': carregarDashboard(); break;
    case 'alunos': carregarAlunos(); break;
    case 'cronograma': carregarSelectAlunos(); break;
    case 'agenda': carregarAgenda(); break;
    case 'financeiro': carregarFinanceiro(); break;
  }
}

/** Toggle sidebar mobile */
function toggleSidebar() {
  const sidebar = document.getElementById('sidebar');
  const overlay = document.getElementById('sidebar-overlay');
  const isOpen = sidebar.classList.contains('open');
  sidebar.classList.toggle('open', !isOpen);
  overlay.classList.toggle('open', !isOpen);
}

function closeSidebar() {
  document.getElementById('sidebar').classList.remove('open');
  document.getElementById('sidebar-overlay').classList.remove('open');
}

/** Logout */
async function fazerLogout() {
  await db.auth.signOut();
  toast('Até logo! 👋', 'info');
}

// ============================================================
//  DASHBOARD
// ============================================================

async function carregarDashboard() {
  // KPI: total de alunos
  const { count: totalAlunos } = await db
    .from('usuarios')
    .select('*', { count: 'exact', head: true })
    .eq('role', 'aluno');
  document.getElementById('kpi-total-alunos').textContent = totalAlunos ?? '—';

  // KPI: aulas hoje
  const inicioDia = new Date();
  inicioDia.setHours(0, 0, 0, 0);
  const fimDia = new Date();
  fimDia.setHours(23, 59, 59, 999);
  const { count: aulasHoje } = await db
    .from('agenda_meet')
    .select('*', { count: 'exact', head: true })
    .gte('data_aula', inicioDia.toISOString())
    .lte('data_aula', fimDia.toISOString());
  document.getElementById('kpi-aulas-hoje').textContent = aulasHoje ?? '—';

  // KPI: financeiro
  await verificarVencimentos();
  const { count: pendentes } = await db
    .from('financeiro')
    .select('*', { count: 'exact', head: true })
    .eq('status', 'pendente');
  const { count: vencidos } = await db
    .from('financeiro')
    .select('*', { count: 'exact', head: true })
    .eq('status', 'vencido');
  document.getElementById('kpi-pendentes').textContent = pendentes ?? '—';
  document.getElementById('kpi-vencidos').textContent = vencidos ?? '—';

  // Lista: próximas aulas
  const { data: proximas } = await db
    .from('agenda_meet')
    .select(`*, aluno:aluno_id(nome), professor:professor_id(nome)`)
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
          <strong>${a.aluno?.nome || '—'}</strong> com ${a.professor?.nome || '—'}
        </div>
        <span style="font-size:0.8125rem;color:var(--gray-400);font-family:'JetBrains Mono',monospace">${formatarDataHora(a.data_aula)}</span>
      </div>`).join('')}</div>`;
  }

  // Lista: cobranças recentes
  const { data: cobrancas } = await db
    .from('financeiro')
    .select(`*, aluno:aluno_id(nome)`)
    .order('created_at', { ascending: false })
    .limit(5);

  const divCobrancas = document.getElementById('dashboard-cobrancas');
  if (!cobrancas || cobrancas.length === 0) {
    divCobrancas.innerHTML = '<p class="list-empty-state">Nenhuma cobrança encontrada.</p>';
  } else {
    divCobrancas.innerHTML = `<div class="dash-list">${cobrancas.map(c => `
      <div class="dash-item">
        <div class="dash-item-dot" style="background:${c.status === 'pago' ? 'var(--green-600)' : c.status === 'vencido' ? 'var(--red-600)' : 'var(--yellow-600)'}"></div>
        <div style="flex:1"><strong>${c.aluno?.nome || '—'}</strong></div>
        <span style="font-family:'JetBrains Mono',monospace;font-weight:600">${formatarValor(c.valor)}</span>
        <span class="badge badge-${c.status}">${c.status}</span>
      </div>`).join('')}</div>`;
  }
}

// ============================================================
//  GESTÃO DE ALUNOS
// ============================================================

/** Carrega todos os usuários na tabela */
async function carregarAlunos() {
  document.getElementById('tbody-alunos').innerHTML = '<tr><td colspan="5" class="table-loading">Carregando...</td></tr>';

  const { data, error } = await db
    .from('usuarios')
    .select('*')
    .order('nome');

  if (error) {
    toast('Erro ao carregar alunos: ' + error.message, 'error');
    return;
  }

  // Busca status financeiro para cada aluno
  await verificarVencimentos();
  const { data: financeiro } = await db
    .from('financeiro')
    .select('aluno_id, status');

  // Mapeia status mais grave por aluno
  const statusMap = {};
  (financeiro || []).forEach(f => {
    const atual = statusMap[f.aluno_id];
    const prioridade = { vencido: 3, pendente: 2, pago: 1 };
    if (!atual || prioridade[f.status] > prioridade[atual]) {
      statusMap[f.aluno_id] = f.status;
    }
  });

  allAlunos = (data || []).filter(u => u.role === 'aluno' || u.role === 'professor');
  renderTabelaAlunos(data || [], statusMap);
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
      ? `<span class="badge badge-${status}">${status}</span>`
      : `<span style="color:var(--gray-300);font-size:0.75rem">—</span>`;

    return `
      <tr>
        <td>
          <div class="aluno-cell">
            ${renderAvatar(u.nome, u.avatar_url)}
            <div>
              <div class="aluno-cell-name">${u.nome || '—'}</div>
            </div>
          </div>
        </td>
        <td><span class="aluno-cell-email">${u.email || '—'}</span></td>
        <td><span class="badge badge-${u.role}">${u.role}</span></td>
        <td>${statusBadge}</td>
        <td>
          <div class="table-actions">
            <button class="action-btn" title="Editar" onclick="abrirModalEditarAluno('${u.id}')">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
            </button>
            <button class="action-btn danger" title="Excluir" onclick="confirmarExclusaoAluno('${u.id}', '${(u.nome || '').replace(/'/g, "\\'")}')">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
            </button>
          </div>
        </td>
      </tr>`;
  }).join('');
}

function filtrarAlunos(busca) {
  const linhas = document.querySelectorAll('#tbody-alunos tr');
  const termo = busca.toLowerCase();
  linhas.forEach(linha => {
    const texto = linha.textContent.toLowerCase();
    linha.style.display = texto.includes(termo) ? '' : 'none';
  });
}

/** Abre modal para novo aluno */
function abrirModalNovoAluno() {
  document.getElementById('modal-aluno-title').textContent = 'Novo Usuário';
  document.getElementById('aluno-id').value = '';
  document.getElementById('form-aluno').reset();
  document.getElementById('senha-hint').textContent = '(obrigatório para novo usuário)';
  document.getElementById('status-field').style.display = 'none';
  abrirModal('modal-aluno');
}

/** Abre modal para editar aluno */
async function abrirModalEditarAluno(id) {
  const { data, error } = await db.from('usuarios').select('*').eq('id', id).single();
  if (error || !data) { toast('Erro ao carregar dados.', 'error'); return; }

  document.getElementById('modal-aluno-title').textContent = 'Editar Usuário';
  document.getElementById('aluno-id').value = data.id;
  document.getElementById('aluno-nome').value = data.nome || '';
  document.getElementById('aluno-email').value = data.email || '';
  document.getElementById('aluno-senha').value = '';
  document.getElementById('aluno-role').value = data.role || 'aluno';
  document.getElementById('aluno-avatar').value = '';
  document.getElementById('senha-hint').textContent = '(deixe em branco para não alterar)';
  abrirModal('modal-aluno');
}

/** Salva aluno (criar ou editar) */
async function salvarAluno(e) {
  e.preventDefault();
  const id = document.getElementById('aluno-id').value;
  const nome = document.getElementById('aluno-nome').value.trim();
  const email = document.getElementById('aluno-email').value.trim();
  const senha = document.getElementById('aluno-senha').value;
  const role = document.getElementById('aluno-role').value;
  const fileInput = document.getElementById('aluno-avatar');
  let avatarUrl = null;

  setLoading(true);
  try {
    if (id) {
       const { data: curr } = await db.from('usuarios').select('avatar_url').eq('id', id).single();
       if (curr) avatarUrl = curr.avatar_url;
    }

    if (fileInput.files && fileInput.files.length > 0) {
      const file = fileInput.files[0];
      const safeName = file.name.replace(/[^a-zA-Z0-9.\-_]/g, '');
      const filePath = `avatars/${Date.now()}_${safeName}`;
      
      const { error: uploadErr } = await db.storage.from('avatars').upload(filePath, file);
      if (uploadErr) {
        throw new Error('Erro no upload do avatar: ' + uploadErr.message);
      }
      
      const { data: pubData } = db.storage.from('avatars').getPublicUrl(filePath);
      avatarUrl = pubData.publicUrl;
    }

    if (id) {
      // Editar — atualiza na tabela usuarios
      const update = { nome, email, role };
      if (avatarUrl) update.avatar_url = avatarUrl;

      const { error } = await db.from('usuarios').update(update).eq('id', id);
      if (error) throw error;

      toast('Usuário atualizado com sucesso!', 'success');
    } else {
      // Criar — cria via Auth e insere na tabela usuarios
      if (!senha || senha.length < 6) {
        toast('A senha deve ter pelo menos 6 caracteres.', 'warning');
        setLoading(false);
        return;
      }

      const { data: authData, error: authError } = await db.auth.admin
        ? await db.auth.signUp({ email, password: senha })
        : await db.auth.signUp({ email, password: senha });

      if (authError) throw authError;

      const userId = authData.user?.id;
      if (!userId) throw new Error('Falha ao obter ID do usuário criado.');

      const { error: insertError } = await db.from('usuarios').insert({
        id: userId,
        nome,
        email,
        role,
        avatar_url: avatarUrl || null
      });
      if (insertError) throw insertError;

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

/** Confirmação de exclusão de aluno */
function confirmarExclusaoAluno(id, nome) {
  document.getElementById('confirm-message').textContent = `Deseja excluir o usuário "${nome}"? Esta ação não pode ser desfeita.`;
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

/** Carrega select de alunos para o cronograma */
async function carregarSelectAlunos() {
  const { data } = await db.from('usuarios').select('id, nome').eq('role', 'aluno').order('nome');
  const sel = document.getElementById('select-aluno-cronograma');
  const opts = (data || []).map(a => `<option value="${a.id}">${a.nome}</option>`).join('');
  sel.innerHTML = '<option value="">— Selecionar aluno —</option>' + opts;
  sel.value = '';
  document.getElementById('btn-nova-tarefa').disabled = true;
  document.getElementById('cronograma-container').innerHTML = `
    <div class="empty-state">
      <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>
      <p>Selecione um aluno para ver o cronograma</p>
    </div>`;
}

/** Carrega cronograma de um aluno específico (admin) */
async function carregarCronogramaAdmin(alunoId) {
  setLoading(true);
  try {
    const { data, error } = await db
      .from('cronogramas')
      .select('*')
      .eq('aluno_id', alunoId)
      .order('dia_semana');

    if (error) throw error;

    const diasOrdem = ['Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado', 'Domingo'];
    const porDia = {};
    diasOrdem.forEach(d => porDia[d] = []);
    (data || []).forEach(t => {
      if (porDia[t.dia_semana]) porDia[t.dia_semana].push(t);
      else porDia[t.dia_semana] = [t];
    });

    const container = document.getElementById('cronograma-container');
    if (!data || data.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>
          <p>Nenhuma tarefa cadastrada para este aluno.</p>
        </div>`;
      return;
    }

    container.innerHTML = `<div class="cronograma-dias">${diasOrdem.map(dia => {
      const tarefas = porDia[dia] || [];
      if (!tarefas.length) return '';
      return `
        <div class="dia-card">
          <div class="dia-header">
            <span>${dia}</span>
            <span style="font-size:0.75rem;opacity:0.7">${tarefas.length} tarefa${tarefas.length > 1 ? 's' : ''}</span>
          </div>
          <div class="dia-tarefas">
            ${tarefas.map(t => `
              <div class="tarefa-item ${t.concluido ? 'concluida' : ''}">
                <div class="tarefa-check">
                  ${t.concluido ? `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="20 6 9 17 4 12"/></svg>` : ''}
                </div>
                <div class="tarefa-body">
                  <div class="tarefa-texto">${t.tarefa}</div>
                  ${t.concluido && t.foto_url ? `
                    <div class="tarefa-evidencia">
                      <img src="${t.foto_url}" alt="Evidência" title="Evidência da tarefa" onclick="window.open('${t.foto_url}','_blank')" />
                    </div>` : ''}
                </div>
                <div class="tarefa-actions">
                  <button class="action-btn danger" title="Excluir tarefa" onclick="confirmarExclusaoTarefa('${t.id}')">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
                  </button>
                </div>
              </div>`).join('')}
          </div>
        </div>`;
    }).filter(Boolean).join('')}</div>`;
  } catch (err) {
    toast('Erro ao carregar cronograma: ' + err.message, 'error');
  } finally {
    setLoading(false);
  }
}

/** Abre modal de nova tarefa */
function abrirModalNovaTarefa() {
  document.getElementById('modal-tarefa-title').textContent = 'Nova Tarefa';
  document.getElementById('tarefa-id').value = '';
  document.getElementById('form-tarefa').reset();
  abrirModal('modal-tarefa');
}

/** Salva tarefa */
async function salvarTarefa(e) {
  e.preventDefault();
  const alunoId = document.getElementById('select-aluno-cronograma').value;
  if (!alunoId) { toast('Selecione um aluno primeiro.', 'warning'); return; }

  const dia = document.getElementById('tarefa-dia').value;
  const tarefa = document.getElementById('tarefa-descricao').value.trim();

  setLoading(true);
  try {
    const { error } = await db.from('cronogramas').insert({
      aluno_id: alunoId,
      dia_semana: dia,
      tarefa,
      concluido: false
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

/** Confirmação de exclusão de tarefa */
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

async function carregarAgenda() {
  const tbody = document.getElementById('tbody-agenda');
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="6" class="table-loading">Carregando...</td></tr>';

  const { data, error } = await db
    .from('agenda_meet')
    .select(`*, aluno:aluno_id(nome, avatar_url), professor:professor_id(nome)`)
    .order('data_aula', { ascending: false });

  if (error) {
    toast('Erro ao carregar agenda: ' + error.message, 'error');
    return;
  }
  if (!data || data.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" class="table-loading">Nenhum agendamento cadastrado.</td></tr>';
    return;
  }

  tbody.innerHTML = data.map(a => `
    <tr>
      <td>
        <div class="aluno-cell">
          ${renderAvatar(a.aluno?.nome, a.aluno?.avatar_url)}
          <span class="aluno-cell-name">${a.aluno?.nome || '—'}</span>
        </div>
      </td>
      <td>${a.professor?.nome || '—'}</td>
      <td style="font-family:'JetBrains Mono',monospace;font-size:0.8125rem">${formatarDataHora(a.data_aula)}</td>
      <td style="max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${a.conteudo_programado || '—'}</td>
      <td>${a.link_meet ? `<a href="${a.link_meet}" target="_blank" class="meet-link">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
        Entrar
      </a>` : '—'}</td>
      <td>
        <div class="table-actions">
          <button class="action-btn" title="Editar" onclick="abrirModalEditarAgendamento('${a.id}')">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
          </button>
          <button class="action-btn danger" title="Excluir" onclick="confirmarExclusaoAgendamento('${a.id}')">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
          </button>
        </div>
      </td>
    </tr>`).join('');
}

/** Popula os selects de aluno e professor no modal de agendamento */
async function popularSelectsAgendamento() {
  try {
    const { data: alunos } = await db.from('usuarios').select('id, nome').eq('role', 'aluno').order('nome');
    const { data: profs } = await db.from('usuarios').select('id, nome').eq('role', 'professor').order('nome');

    const selAluno = document.getElementById('agendamento-aluno');
    const selProf = document.getElementById('agendamento-professor');

    // Preserva valor atual para edição
    const valorAluno = selAluno.value;
    const valorProf = selProf.value;

    selAluno.innerHTML = '<option value="">— Selecione o aluno —</option>' +
      (alunos || []).map(a => `<option value="${a.id}">${a.nome}</option>`).join('');
    selProf.innerHTML = '<option value="">— Selecione o professor —</option>' +
      (profs || []).map(p => `<option value="${p.id}">${p.nome}</option>`).join('');

    // Restaura valores se estiver editando
    if (valorAluno) selAluno.value = valorAluno;
    if (valorProf) selProf.value = valorProf;
  } catch (err) {
    toast('Erro ao carregar alunos/professores: ' + err.message, 'error');
  }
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

  // Popula os selects primeiro
  await popularSelectsAgendamento();

  // Agora define os valores
  document.getElementById('agendamento-aluno').value = data.aluno_id || '';
  document.getElementById('agendamento-professor').value = data.professor_id || '';

  // Formata para datetime-local input
  const dt = new Date(data.data_aula);
  const dtLocal = new Date(dt.getTime() - dt.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  document.getElementById('agendamento-data').value = dtLocal;
  document.getElementById('agendamento-link').value = data.link_meet || '';
  document.getElementById('agendamento-conteudo').value = data.conteudo_programado || '';
  abrirModal('modal-agendamento');
}

async function salvarAgendamento(e) {
  e.preventDefault();
  const id = document.getElementById('agendamento-id').value;

  // Validação manual para evitar que o spinner trave
  const alunoId = document.getElementById('agendamento-aluno').value;
  const professorId = document.getElementById('agendamento-professor').value;
  const dataVal = document.getElementById('agendamento-data').value;

  if (!alunoId) { toast('Selecione um aluno.', 'warning'); return; }
  if (!professorId) { toast('Selecione um professor.', 'warning'); return; }
  if (!dataVal) { toast('Informe a data e hora da aula.', 'warning'); return; }

  const dataAula = new Date(dataVal);
  if (isNaN(dataAula.getTime())) { toast('Data inválida.', 'warning'); return; }

  const linkRaw = document.getElementById('agendamento-link').value.trim();
  const payload = {
    aluno_id: alunoId,
    professor_id: professorId,
    data_aula: dataAula.toISOString(),
    link_meet: linkRaw || null,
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

/** Verifica e atualiza cobranças vencidas automaticamente */
async function verificarVencimentos() {
  try {
    // Busca cobranças pendentes com vencimento anterior a hoje
    const { data } = await db
      .from('financeiro')
      .select('id')
      .eq('status', 'pendente')
      .lt('data_vencimento', hoje());

    if (data && data.length > 0) {
      const ids = data.map(d => d.id);
      await db.from('financeiro').update({ status: 'vencido' }).in('id', ids);
    }
  } catch (err) {
    // Silencioso — não bloqueia o carregamento
    console.warn('Erro ao verificar vencimentos:', err);
  }
}

async function carregarFinanceiro() {
  document.getElementById('tbody-financeiro').innerHTML = '<tr><td colspan="5" class="table-loading">Carregando...</td></tr>';

  await verificarVencimentos();

  const { data, error } = await db
    .from('financeiro')
    .select(`*, aluno:aluno_id(nome, avatar_url)`)
    .order('data_vencimento', { ascending: false });

  if (error) {
    toast('Erro ao carregar financeiro: ' + error.message, 'error');
    return;
  }

  // Resumo
  const pagos = (data || []).filter(c => c.status === 'pago').length;
  const pendentes = (data || []).filter(c => c.status === 'pendente').length;
  const vencidos = (data || []).filter(c => c.status === 'vencido').length;

  document.getElementById('fin-summary').innerHTML = `
    <div class="fin-badge fin-badge-green">✓ ${pagos} pago${pagos !== 1 ? 's' : ''}</div>
    <div class="fin-badge fin-badge-yellow">⏳ ${pendentes} pendente${pendentes !== 1 ? 's' : ''}</div>
    <div class="fin-badge fin-badge-red">⚠ ${vencidos} vencido${vencidos !== 1 ? 's' : ''}</div>`;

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
          <span class="aluno-cell-name">${c.aluno?.nome || '—'}</span>
        </div>
      </td>
      <td style="font-family:'JetBrains Mono',monospace;font-weight:700">${formatarValor(c.valor)}</td>
      <td style="font-family:'JetBrains Mono',monospace;font-size:0.8125rem">${formatarData(c.data_vencimento)}</td>
      <td><span class="badge badge-${c.status}">${c.status}</span></td>
      <td>
        <div class="table-actions">
          <button class="action-btn" title="Editar" onclick="abrirModalEditarCobranca('${c.id}')">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
          </button>
          <button class="action-btn danger" title="Excluir" onclick="confirmarExclusaoCobranca('${c.id}')">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
          </button>
        </div>
      </td>
    </tr>`).join('');
}

async function popularSelectCobranca() {
  const { data } = await db.from('usuarios').select('id, nome').eq('role', 'aluno').order('nome');
  const sel = document.getElementById('cobranca-aluno');
  sel.innerHTML = '<option value="">— Selecione o aluno —</option>' +
    (data || []).map(a => `<option value="${a.id}">${a.nome}</option>`).join('');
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
  document.getElementById('cobranca-id').value = data.id;
  document.getElementById('cobranca-aluno').value = data.aluno_id;
  document.getElementById('cobranca-valor').value = data.valor;
  document.getElementById('cobranca-vencimento').value = data.data_vencimento;
  document.getElementById('cobranca-status').value = data.status;
  document.getElementById('status-field').style.display = 'flex';
  abrirModal('modal-cobranca');
}

async function salvarCobranca(e) {
  e.preventDefault();
  const id = document.getElementById('cobranca-id').value;
  const payload = {
    aluno_id: document.getElementById('cobranca-aluno').value,
    valor: parseFloat(document.getElementById('cobranca-valor').value),
    data_vencimento: document.getElementById('cobranca-vencimento').value,
    status: id ? document.getElementById('cobranca-status').value : 'pendente'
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
//  LÓGICA DO ALUNO
// ============================================================

function inicializarAluno() {
  mostrarView('aluno');

  // Preenche nome e avatar
  document.getElementById('aluno-name').textContent = currentProfile.nome || 'Aluno';
  const alunoAvatar = document.getElementById('aluno-avatar');
  if (currentProfile.avatar_url) {
    alunoAvatar.innerHTML = `<img src="${currentProfile.avatar_url}" alt="Avatar" onerror="this.parentElement.textContent='${iniciais(currentProfile.nome)}'" />`;
  } else {
    alunoAvatar.textContent = iniciais(currentProfile.nome);
  }

  // Navegação superior
  document.querySelectorAll('.aluno-nav-item').forEach(item => {
    item.addEventListener('click', () => {
      const section = item.dataset.alunoSection;
      alunoGoTo(section);
    });
  });

  // Logout
  document.getElementById('aluno-logout').addEventListener('click', fazerLogout);

  // Fecha modais
  document.querySelectorAll('[data-close]').forEach(btn => {
    btn.addEventListener('click', () => fecharModal(btn.dataset.close));
  });
  document.querySelectorAll('.modal-overlay').forEach(overlay => {
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) fecharModal(overlay.id);
    });
  });

  // Preview de evidência
  document.getElementById('evidencia-file').addEventListener('change', (e) => {
    const preview = document.getElementById('evidencia-preview');
    const img = document.getElementById('evidencia-img');
    if (e.target.files && e.target.files[0]) {
      const reader = new FileReader();
      reader.onload = function(evt) {
        img.src = evt.target.result;
        preview.classList.remove('hidden');
      };
      reader.readAsDataURL(e.target.files[0]);
    } else {
      preview.classList.add('hidden');
    }
  });

  // Salvar evidência
  document.getElementById('btn-salvar-evidencia').addEventListener('click', salvarEvidenciaAluno);

  // Carrega seção inicial
  alunoGoTo('meu-cronograma');
}

/** Navega entre seções do aluno */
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
    case 'meu-cronograma': carregarCronogramaAluno(); break;
    case 'minha-agenda': carregarAgendaAluno(); break;
    case 'meu-financeiro': carregarFinanceiroAluno(); break;
  }
}

/** Carrega o cronograma do aluno logado */
async function carregarCronogramaAluno() {
  const container = document.getElementById('aluno-cronograma-container');
  container.innerHTML = '<div class="table-loading">Carregando cronograma...</div>';

  const { data, error } = await db
    .from('cronogramas')
    .select('*')
    .eq('aluno_id', currentProfile.id)
    .order('dia_semana');

  if (error) { toast('Erro ao carregar cronograma.', 'error'); return; }

  const diasOrdem = ['Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado', 'Domingo'];
  const porDia = {};
  diasOrdem.forEach(d => porDia[d] = []);
  (data || []).forEach(t => {
    if (porDia[t.dia_semana]) porDia[t.dia_semana].push(t);
    else porDia[t.dia_semana] = [t];
  });

  const diasComTarefas = diasOrdem.filter(d => porDia[d].length > 0);

  if (!diasComTarefas.length) {
    container.innerHTML = `
      <div class="empty-state">
        <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>
        <p>Nenhuma tarefa cadastrada ainda.</p>
      </div>`;
    return;
  }

  container.innerHTML = diasComTarefas.map(dia => {
    const tarefas = porDia[dia];
    const concluidas = tarefas.filter(t => t.concluido).length;
    return `
      <div class="dia-card-aluno">
        <div class="dia-header-aluno">
          <span>${dia}</span>
          <span class="dia-badge-count">${concluidas}/${tarefas.length}</span>
        </div>
        <div class="dia-tarefas-aluno">
          ${tarefas.map(t => `
            <div class="tarefa-aluno ${t.concluido ? 'concluida' : ''}" onclick="clicarTarefaAluno('${t.id}', ${t.concluido})">
              <div class="tarefa-check-aluno">
                ${t.concluido ? `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="20 6 9 17 4 12"/></svg>` : ''}
              </div>
              <div class="tarefa-body">
                <div class="tarefa-texto">${t.tarefa}</div>
                ${t.concluido ? `
                  <div class="tarefa-aluno-evidencia">
                    ${t.foto_url ? `<img src="${t.foto_url}" alt="Evidência" onclick="event.stopPropagation();window.open('${t.foto_url}','_blank')" />` : ''}
                    <span class="evidencia-label">✓ Concluída</span>
                  </div>` : ''}
              </div>
            </div>`).join('')}
        </div>
      </div>`;
  }).join('');
}

/** Clique em tarefa do aluno */
function clicarTarefaAluno(tarefaId, jaConcluida) {
  if (jaConcluida) return; // Não permite desconcluir
  document.getElementById('evidencia-tarefa-id').value = tarefaId;
  document.getElementById('evidencia-file').value = '';
  document.getElementById('evidencia-preview').classList.add('hidden');
  abrirModal('modal-evidencia');
}

/** Salva evidência e marca tarefa como concluída */
async function salvarEvidenciaAluno() {
  const tarefaId = document.getElementById('evidencia-tarefa-id').value;
  const fileInput = document.getElementById('evidencia-file');

  setLoading(true);
  try {
    let fotoUrl = null;
    if (fileInput.files && fileInput.files.length > 0) {
      const file = fileInput.files[0];
      const safeName = file.name.replace(/[^a-zA-Z0-9.\-_]/g, '');
      const filePath = `${Date.now()}_${safeName}`;
      
      const { error: uploadErr } = await db.storage.from('evidencias').upload(filePath, file);
      if (uploadErr) {
        throw new Error('Erro no upload da evidência: ' + uploadErr.message);
      }
      
      const { data: pubData } = db.storage.from('evidencias').getPublicUrl(filePath);
      fotoUrl = pubData.publicUrl;
    }

    const { error } = await db
      .from('cronogramas')
      .update({ concluido: true, foto_url: fotoUrl, updated_at: new Date().toISOString() })
      .eq('id', tarefaId);

    if (error) throw error;

    toast('Tarefa marcada como concluída! 🎉', 'success');
    fecharModal('modal-evidencia');
    carregarCronogramaAluno();
  } catch (err) {
    toast('Erro ao atualizar tarefa: ' + err.message, 'error');
  } finally {
    setLoading(false);
  }
}

/** Carrega agenda de aulas do aluno */
async function carregarAgendaAluno() {
  const divProximas = document.getElementById('aluno-agenda-proximas');
  const divPassadas = document.getElementById('aluno-agenda-passadas');
  divProximas.innerHTML = '<div class="table-loading">Carregando aulas...</div>';
  divPassadas.innerHTML = '';

  const { data, error } = await db
    .from('agenda_meet')
    .select(`*, professor:professor_id(nome)`)
    .eq('aluno_id', currentProfile.id)
    .order('data_aula', { ascending: false });

  if (error) { toast('Erro ao carregar aulas.', 'error'); return; }

  const agora = new Date();
  const proximas = (data || []).filter(a => new Date(a.data_aula) >= agora);
  const passadas = (data || []).filter(a => new Date(a.data_aula) < agora);

  const renderAulaCard = (a) => {
    const dt = new Date(a.data_aula);
    const dia = dt.getDate().toString().padStart(2, '0');
    const mes = dt.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '');
    const hora = dt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

    return `
      <div class="aula-card">
        <div class="aula-date">
          <span class="aula-day">${dia}</span>
          <span class="aula-month">${mes}</span>
        </div>
        <div class="aula-info">
          <div class="aula-professor">Prof. ${a.professor?.nome || '—'}</div>
          <div class="aula-conteudo">${a.conteudo_programado || 'Aula sem descrição'}</div>
          <div class="aula-hora">🕐 ${hora}</div>
        </div>
        ${a.link_meet ? `
          <a href="${a.link_meet}" target="_blank" class="btn btn-primary btn-sm">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
            Entrar
          </a>` : ''}
      </div>`;
  };

  if (proximas.length === 0) {
    divProximas.innerHTML = `<div class="empty-state"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg><p>Nenhuma aula agendada.</p></div>`;
  } else {
    divProximas.innerHTML = proximas.map(renderAulaCard).join('');
  }

  divPassadas.innerHTML = passadas.length ? passadas.map(renderAulaCard).join('') : '<p class="list-empty-state">Sem aulas anteriores.</p>';
}

/** Carrega financeiro do aluno */
async function carregarFinanceiroAluno() {
  const container = document.getElementById('aluno-financeiro-container');
  container.innerHTML = '<div class="table-loading">Carregando cobranças...</div>';

  await verificarVencimentos();

  const { data, error } = await db
    .from('financeiro')
    .select('*')
    .eq('aluno_id', currentProfile.id)
    .order('data_vencimento', { ascending: false });

  if (error) { toast('Erro ao carregar cobranças.', 'error'); return; }

  if (!data || data.length === 0) {
    container.innerHTML = `<div class="empty-state"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg><p>Nenhuma cobrança encontrada.</p></div>`;
    return;
  }

  container.innerHTML = data.map(c => `
    <div class="cobranca-card">
      <div class="cobranca-valor">${formatarValor(c.valor)}</div>
      <div class="cobranca-info">
        <div class="cobranca-vencimento">Vence em: ${formatarData(c.data_vencimento)}</div>
      </div>
      <span class="badge badge-${c.status}">${c.status}</span>
    </div>`).join('');
}

// ============================================================
//  INICIALIZAÇÃO
// ============================================================
document.addEventListener('DOMContentLoaded', init);

function restaurarTelaAoRetornar() {
  try {
    setLoading(false);

    const spinner = document.getElementById('global-spinner');
    if (spinner) spinner.classList.add('hidden');

    const loginBtn = document.getElementById('login-btn');
    if (loginBtn) loginBtn.disabled = false;

    const btnText = loginBtn ? loginBtn.querySelector('.btn-text') : null;
    const btnSpinner = loginBtn ? loginBtn.querySelector('.btn-spinner') : null;

    if (btnText) btnText.classList.remove('hidden');
    if (btnSpinner) btnSpinner.classList.add('hidden');

    if (typeof closeSidebar === 'function') {
      closeSidebar();
    }

    document.querySelectorAll('.modal-overlay').forEach((modal) => {
      modal.classList.add('hidden');
    });

    if (currentProfile) {
      if (currentProfile.role === 'admin' || currentProfile.role === 'professor') {
        mostrarView('admin');
      } else {
        mostrarView('aluno');
      }
    }
  } catch (err) {
    const spinner = document.getElementById('global-spinner');
    if (spinner) spinner.classList.add('hidden');
  }
}

window.addEventListener('pageshow', function (event) {
  if (event.persisted) {
    restaurarTelaAoRetornar();
  } else {
    setTimeout(() => {
      const spinner = document.getElementById('global-spinner');
      if (spinner && !currentProfile) {
        spinner.classList.add('hidden');
      }
    }, 0);
  }
});

document.addEventListener('visibilitychange', function () {
  if (document.visibilityState === 'visible') {
    setTimeout(() => {
      const spinner = document.getElementById('global-spinner');
      if (spinner && !spinner.classList.contains('hidden') && currentProfile) {
        restaurarTelaAoRetornar();
      }
    }, 80);
  }
});

window.addEventListener('focus', function () {
  setTimeout(() => {
    const spinner = document.getElementById('global-spinner');
    if (spinner && !spinner.classList.contains('hidden') && currentProfile) {
      restaurarTelaAoRetornar();
    }
  }, 80);
});