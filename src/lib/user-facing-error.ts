/** Erro com mensagem escrita para o usuário, que a tela de erro pode exibir como está. */
export class UserFacingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UserFacingError";
  }
}
