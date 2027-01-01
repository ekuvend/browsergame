import { EngineSynth, type EngineVoice } from './EngineSynth';

/** Names that exist only on the audio thread. */
declare const sampleRate: number;
declare const registerProcessor: (name: string, c: unknown) => void;
declare class AudioWorkletProcessor {
  constructor(options?: unknown);
}

class EngineProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: 'rpm', defaultValue: 800, automationRate: 'k-rate' }, { name: 'load', defaultValue: 0, automationRate: 'k-rate' }];
  }

  private synth: EngineSynth;

  constructor(options: { processorOptions: { cylinders: number; voice?: EngineVoice } }) {
    super(options);
    this.synth = new EngineSynth(sampleRate, options.processorOptions.cylinders, options.processorOptions.voice);
  }

  process(_: unknown, outputs: Float32Array[][], p: Record<string, Float32Array>): boolean {
    this.synth.render(outputs[0][0], { rpm: p.rpm[0], load: p.load[0] });
    return true;
  }
}

registerProcessor('engine', EngineProcessor);
