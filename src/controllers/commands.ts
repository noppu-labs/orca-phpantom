import type { Lifecycle } from '../services/lifecycle.ts';
import type { StatusSummary } from '../services/status-summary.ts';

interface CommandsControllerOptions {
  lifecycle: Lifecycle;
  statusSummary: StatusSummary;
}

class CommandsController {
  private readonly lifecycle: Lifecycle;
  private readonly statusSummary: StatusSummary;

  public constructor({ lifecycle, statusSummary }: CommandsControllerOptions) {
    this.lifecycle = lifecycle;
    this.statusSummary = statusSummary;
  }

  public status(): string {
    return this.statusSummary.text();
  }

  public async restart(): Promise<string> {
    const running = await this.lifecycle.restart();
    return running === 0
      ? 'PHPantom: nothing was running; servers start again as PHP files open.'
      : `PHPantom: stopped ${running} server(s); open editors start them again.`;
  }
}

export { CommandsController };
export type { CommandsControllerOptions };
