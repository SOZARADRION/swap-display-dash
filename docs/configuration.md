# Configuração local

## Variáveis

Copie `.env.example` para `.env` e preencha os valores do seu ambiente.

| Variável                        | Destino     | Finalidade                               |
| ------------------------------- | ----------- | ---------------------------------------- |
| `VITE_SUPABASE_URL`             | Web/desktop | URL do projeto Supabase                  |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Web/desktop | Chave publicável do cliente              |
| `SUPABASE_URL`                  | Servidor    | URL usada no contexto de servidor        |
| `SUPABASE_PUBLISHABLE_KEY`      | Servidor    | Chave publicável no contexto de servidor |

As variáveis `VITE_*` são incorporadas ao código distribuído. Use a chave publicável, com RLS configurada; não use `service_role` ou `sb_secret_*` nesses campos.

Após alterar as variáveis, reinicie o servidor de desenvolvimento. Builds já gerados precisam ser refeitos para incorporar mudanças em `VITE_*`.

## Preparar o Supabase

1. Use um projeto de desenvolvimento separado de dados reais.
2. Revise as migrações em `supabase/migrations/` e aplique-as em ordem de data no ambiente correto. A configuração versionada identifica um projeto existente; não vincule outro projeto nem execute migrações sem conferir o destino.
3. Configure autenticação por e-mail e, se necessário, o provedor Google.
4. Configure os redirecionamentos permitidos para o ambiente local e para o ambiente de implantação. O código usa a origem atual para compor redirecionamentos.
5. Verifique as tabelas, políticas RLS, funções de gestão e acesso a Realtime.
6. Cadastre a primeira dona, como explicado abaixo. Sem isso, ninguém consegue aprovar contas.
7. Prepare os papéis de teste de acordo com as migrações. Um cadastro novo fica pendente, sem acesso aos pedidos, até a dona atribuir um papel na tela Usuários.

### Primeira dona

As migrações não cadastram ninguém: em um banco novo, todas as contas nascem pendentes, e só a dona aprova contas. Para cadastrar a primeira:

1. Crie a conta da dona pela tela de cadastro do app.
2. No painel do Supabase, abra o **SQL Editor** do projeto certo.
3. Troque `dona@exemplo.com` pelo e-mail da conta e execute:

```sql
DO $$
DECLARE
  dona uuid;
BEGIN
  SELECT id INTO dona FROM auth.users WHERE lower(email) = lower('dona@exemplo.com');
  IF dona IS NULL THEN
    RAISE EXCEPTION 'Nenhuma conta com esse e-mail. Crie a conta no app primeiro.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.app_owners) THEN
    RAISE EXCEPTION 'Já existe uma dona cadastrada. Nada foi alterado.';
  END IF;
  INSERT INTO public.user_roles (user_id, role) VALUES (dona, 'admin')
  ON CONFLICT (user_id) DO UPDATE SET role = 'admin';
  INSERT INTO public.app_owners (user_id) VALUES (dona);
END
$$;
```

A conta passa a ser `admin` e dona, e a tela **Usuários** aparece para ela. Se já existir uma dona, o comando não altera nada. Para trocar a dona, remova a atual com `DELETE FROM public.app_owners;` e execute o bloco com o novo e-mail; a dona anterior continua `admin`, e o papel dela pode ser ajustado na tela Usuários.

As migrações alteram permissões e estruturas do banco. A revisão deste repositório não aplica mudanças em um banco remoto nem cria usuários de produção.

## Avisos no celular (Firebase)

Pedido novo entra na fila `push_queue`, o banco chama a função `notify-new-requests` e ela envia o aviso pelo Firebase, mesmo com o app Android fechado.

- Segredo no Supabase: `FIREBASE_SERVICE_ACCOUNT`, com o JSON inteiro da conta de serviço do projeto `swap-display-dash`. Nunca coloque essa chave no repositório.
- Publicar a função: `npx supabase functions deploy notify-new-requests --project-ref obvxltlhyyhtopxxwbdk --use-api`.
- Compilar o Android: baixe o `google-services.json` no console do Firebase para `src-tauri/gen/android/app/`. Ele fica fora do Git.

## Diagnóstico

| Sintoma                          | Conferir                                                                      |
| -------------------------------- | ----------------------------------------------------------------------------- |
| Mensagem de variável ausente     | `.env`, nomes das variáveis e reinício do Vite                                |
| Acesso negado a uma tela         | Papel do usuário e regras do banco                                            |
| Login Google não retorna         | Provedor e URLs de redirecionamento                                           |
| Painel não atualiza              | Autenticação, acesso às tabelas e Realtime                                    |
| Desktop não encontra a interface | `npm run build`, pasta `dist/client` e servidor local no modo desenvolvimento |
