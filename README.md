# Leitor

Aplicativo web pessoal para guardar livros em PDF e acompanhar a leitura: progresso por página, grifos coloridos, anotações em Markdown e estatísticas. Tudo roda no navegador (client-side); o backend é apenas o Supabase (Auth, Postgres e Storage).

## Recursos

- **Conta:** cadastro e login com Supabase Auth.
- **Biblioteca:** upload de PDF, capas geradas automaticamente a partir da primeira página, busca, ordenação e remoção.
- **Leitor:** PDF renderizado página a página, progresso salvo automaticamente, zoom, tela cheia e navegação por teclado/toque.
- **Sem perda de dados:** progresso e grifos ficam guardados no navegador até o Supabase confirmar; se a conexão cair, são enviados depois.
- **Grifos e anotações:** grifos em quatro cores diretamente sobre o texto do PDF e anotações em Markdown com preview.
- **Organizar páginas:** reordenar por arrastar, rotacionar, excluir páginas e salvar um novo PDF.
- **Dashboard:** livro em andamento, cards de estatísticas, gráfico dos últimos 14 dias e itens recentes.
- **Interface:** tema claro/escuro persistente, layout responsivo (topbar no desktop e dock inferior no mobile), animações e visual Material 3 Expressive sobre a paleta do projeto (`Palette.png`).

## Stack

- HTML, CSS e JavaScript puro (ES Modules), sem etapa de build.
- [Supabase JS](https://supabase.com/docs/reference/javascript) para autenticação, banco e storage.
- [PDF.js](https://mozilla.github.io/pdf.js/) para leitura e renderização dos PDFs.
- [pdf-lib](https://pdf-lib.js.org/) para gerar o PDF depois de editar páginas.
- [marked](https://marked.js.org/) + [DOMPurify](https://github.com/cure53/DOMPurify) para renderizar Markdown com segurança.
- Fontes: Bricolage Grotesque, Instrument Sans e DM Mono (Google Fonts).

Todas as bibliotecas de terceiros são carregadas por CDN direto no `index.html`.

## Estrutura

```text
.
├── index.html          # markup das telas, sprite de ícones e CDNs
├── styles.css          # tokens de design, temas claro/escuro e layout responsivo
├── Palette.png         # referência da paleta de cores
└── js/
    ├── app.js          # inicialização, autenticação, rotas, tema e indicador da navbar
    ├── state.js        # estado em memória dos livros e revisão de renderização
    ├── supabase.js     # cliente Supabase e operações de banco/storage
    ├── drafts.js       # rascunhos locais e envio de progresso e grifos
    ├── pdf.js          # abertura de PDFs (opções de segurança e fontes)
    ├── config.js       # URL, chave publicável e bucket do Supabase
    ├── dashboard.js    # tela de início e estatísticas
    ├── library.js      # biblioteca de livros
    ├── pages.js        # gerenciamento de páginas e geração de novo PDF
    ├── reader.js       # leitor de PDF, grifos e progresso
    ├── highlights.js   # tela de grifos e notas
    ├── note-editor.js  # editor de anotações
    ├── markdown.js     # renderização de Markdown
    ├── covers.js       # cache de capas em IndexedDB
    ├── upload.js       # fluxo de upload de PDF
    ├── ui.js           # toasts, modais e botões de ação
    └── util.js         # utilitários compartilhados
```

## Rodando localmente

O projeto não tem dependências para instalar. Como usa ES Modules, precisa ser servido por HTTP (abrir via `file://` não funciona).

```bash
python -m http.server 5173
```

Depois acesse <http://localhost:5173>.

## Backend (Supabase)

A configuração do cliente fica em `js/config.js`:

```js
export const SUPABASE_URL = 'https://<seu-projeto>.supabase.co';
export const SUPABASE_ANON_KEY = '<sua-chave-publicavel>';
export const PDF_BUCKET = 'pdfs';
```

O projeto espera:

- Tabela `books` no Postgres, com os campos usados pelo app: `id`, `name`, `pages`, `file_path`, `added`, `page`, `max`, `log` (JSON), `highlights` (JSON) e vínculo com o usuário autenticado.
- Bucket `pdfs` no Storage, com um PDF por livro no caminho `<user_id>/<book_id>.pdf`.
- Row Level Security ativada em `books` e no bucket, restringindo leitura e escrita ao dono de cada linha/arquivo.

> A chave publicável/anon do Supabase é feita para ficar no client-side; a proteção dos dados depende das políticas de RLS.

## Deploy

É um site estático: basta publicar a raiz do repositório em Vercel, Netlify, GitHub Pages ou similar, sem comando de build e sem diretório de saída. Cada push na branch `main` pode disparar um novo deploy na Vercel.
