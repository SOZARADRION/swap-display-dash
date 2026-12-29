<div align="center">

![Swap Display Dash — Operação à vista](docs/assets/banner.svg)

**Pedidos de equipamentos organizados. Equipes com mais visibilidade.**

Painel web e aplicativos de Windows e Android para acompanhar solicitações de troca e aluguel de equipamentos.

[![Baixar para Windows](https://img.shields.io/badge/Baixar_para_Windows-64_bits-047857?style=for-the-badge)](https://github.com/SOZARADRION/swap-display-dash/releases/latest/download/SwapDisplayDash-Setup.exe)
[![Baixar para Android](https://img.shields.io/badge/Baixar_para_Android-7_ou_mais_novo-3DDC84?style=for-the-badge)](https://github.com/SOZARADRION/swap-display-dash/releases/latest/download/SwapDisplayDash-Android.apk)

[![Versão mais recente](https://img.shields.io/github/v/release/SOZARADRION/swap-display-dash?label=vers%C3%A3o%20mais%20recente)](https://github.com/SOZARADRION/swap-display-dash/releases/latest)

[**DOWNLOADS**](https://github.com/SOZARADRION/swap-display-dash/releases) · [Instalar no Windows](#instalar-no-windows) · [Instalar no Android](#instalar-no-android) · [Executar em desenvolvimento](#executar-no-windows) · [Funcionalidades](#funcionalidades) · [Arquitetura](docs/architecture.md) · [Desktop e releases](docs/desktop.md)

![React](https://img.shields.io/badge/React-19-087EA4?style=flat-square&logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Tauri](https://img.shields.io/badge/Tauri-2-7C3AED?style=flat-square&logo=tauri&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-Auth_%2B_Database-047857?style=flat-square&logo=supabase&logoColor=white)
[![Quality](https://github.com/SOZARADRION/swap-display-dash/actions/workflows/quality.yml/badge.svg)](https://github.com/SOZARADRION/swap-display-dash/actions/workflows/quality.yml)

</div>

## Instalar no Windows

1. Baixe o [instalador mais recente para Windows 64 bits](https://github.com/SOZARADRION/swap-display-dash/releases/latest/download/SwapDisplayDash-Setup.exe).
2. Abra `SwapDisplayDash-Setup.exe` e siga as instruções do instalador.
3. Se o Windows mostrar um aviso do SmartScreen, confirme que o arquivo veio deste repositório e escolha **Mais informações → Executar assim mesmo**. O instalador ainda não tem certificado de assinatura de código.

Para consultar as notas da versão e outros arquivos, abra a [release mais recente](https://github.com/SOZARADRION/swap-display-dash/releases/latest). Quem já tem o app instalado recebe as novas versões pelo aviso de atualização.

## Instalar no Android

1. No celular, baixe o [app para Android](https://github.com/SOZARADRION/swap-display-dash/releases/latest/download/SwapDisplayDash-Android.apk). Funciona no Android 7 ou mais novo.
2. Abra o arquivo baixado. Se o Android pedir, permita a instalação pelo navegador: o app não está na Play Store.
3. Entre com sua conta (e-mail e senha ou Google) e toque em **Permitir** nas notificações, para receber os pedidos novos mesmo com o app fechado.

O app do Android não se atualiza sozinho: para mudar de versão, baixe o arquivo de novo e instale por cima, sem desinstalar.

## O projeto

O Swap Display Dash centraliza o acompanhamento de pedidos de equipamentos em uma interface Kanban, com estados de **Pendente**, **Em andamento** e **Concluído**. Trocas e aluguéis possuem painéis próprios, com atualização por eventos do Supabase Realtime.

A aplicação combina uma interface React com TanStack Start e uma distribuição desktop em Tauri. Este repositório também contém as migrações SQL que definem tabelas, permissões e funções do banco.

## Funcionalidades

| Área                | Recursos implementados no código                                          |
| ------------------- | ------------------------------------------------------------------------- |
| Monitor de trocas   | Kanban de pedidos e aviso sonoro para novos registros                     |
| Monitor de aluguéis | Visualização separada das solicitações de aluguel                         |
| Pedidos             | Cadastro de cliente, contrato, responsável e equipamento                  |
| Gestão              | Atualização de status e exclusão de pedidos conforme permissões           |
| Histórico           | Registro de alterações e exclusões                                        |
| Acesso              | Autenticação por e-mail/senha e Google, conforme configuração do Supabase |
| Usuários            | Gestão de papéis e recursos administrativos para o proprietário           |
| Desktop             | Janela nativa e integração de atualização com releases assinadas          |

**Os recursos dependem da configuração do Supabase e das permissões do banco.** O código disponível não representa uma demonstração pública com dados de teste. Não há credenciais incluídas neste guia.

## Executar no Windows

### 1. Preparar

Use **Node.js 24**, npm e Git. Para o modo web, Rust e ferramentas nativas do Windows não são necessários.

```powershell
git clone https://github.com/SOZARADRION/swap-display-dash.git
cd swap-display-dash
npm ci
Copy-Item .env.example .env
```

### 2. Configurar

Preencha `.env` com a URL e a chave **publicável** do seu projeto Supabase. O arquivo de exemplo contém apenas marcadores. Configure autenticação, URLs de redirecionamento, migrações e permissões conforme o [guia de configuração](docs/configuration.md).

### 3. Iniciar

```powershell
npm run dev
```

Abra [localhost:8080](http://localhost:8080). Não é necessário reinstalar as dependências a cada execução.

## Comandos

| Comando                 | Finalidade                                                        |
| ----------------------- | ----------------------------------------------------------------- |
| `npm run dev`           | Servidor web de desenvolvimento                                   |
| `npm run typecheck`     | Conferência dos tipos TypeScript                                  |
| `npm run lint`          | Regras ESLint de qualidade do código                              |
| `npm run format:check`  | Checagem separada de formatação com Prettier                      |
| `npm run build`         | Compilação web e preparação do HTML para o desktop                |
| `npm run preview`       | Prévia local do build, conforme configuração do Vite              |
| `npm run desktop:dev`   | Tauri em desenvolvimento; iniciar o servidor web antes            |
| `npm run desktop:build` | Gerar o aplicativo desktop com os pré-requisitos nativos          |
| `npm run format`        | Reformatar arquivos; revisar as alterações antes de salvar no Git |

O `postbuild` copia `dist/client/_shell.html` para `dist/client/index.html`, utilizado pelo Tauri. Veja o [guia desktop](docs/desktop.md) antes de gerar instaladores ou releases.

## Organização

```text
swap-display-dash/
├── .github/                  # Automações e modelos de colaboração
├── docs/                     # Arquitetura, configuração e manutenção
├── public/                   # Recursos estáticos
├── scripts/                  # Preparação do build
├── src/
│   ├── components/           # Interface e componentes reutilizáveis
│   ├── hooks/                # Acesso e comportamento compartilhado
│   ├── integrations/supabase/# Clientes e tipos do banco
│   ├── lib/                  # Utilitários e tratamento de erros
│   └── routes/               # Rotas TanStack baseadas em arquivos
├── src-tauri/                # Aplicativo Rust, configuração e ícones
└── supabase/migrations/      # Evolução do banco de dados
```

O [mapa da arquitetura](docs/architecture.md) explica as rotas e os limites entre frontend, banco e desktop. `src/routeTree.gen.ts` é gerado automaticamente. O antigo inventário `estrutura.txt` foi preservado em [docs/archive/estrutura-original.txt](docs/archive/estrutura-original.txt); a estrutura acima e os arquivos atuais são a referência.

## Qualidade e colaboração

- [Como contribuir](CONTRIBUTING.md)
- [Estado das verificações e próximos ajustes](docs/maintenance.md)
- [Cuidados com configuração e dados](SECURITY.md)

## Autor e uso

Mantido por [Adrion Sozar](https://github.com/SOZARADRION).

O repositório ainda não declara uma licença de uso. A disponibilidade pública do código não substitui uma licença; confirme com o autor antes de redistribuir ou incorporar o projeto em outro produto.
