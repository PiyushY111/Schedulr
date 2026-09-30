/** Input the engine refuses to compute (the API validates first, so this signals a caller bug). */
export class EngineInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EngineInputError';
  }
}
