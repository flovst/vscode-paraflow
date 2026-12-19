export type ParaFlowMode = 'LivePreview' | 'ReadingView' | 'SourceMode';
export const modes: ParaFlowMode[] = ['LivePreview', 'ReadingView', 'SourceMode'];
export const toggleMode = (mode: ParaFlowMode, key: 'source' | 'reading'): ParaFlowMode => key === 'source' ? (mode === 'SourceMode' ? 'LivePreview' : 'SourceMode') : (mode === 'ReadingView' ? 'LivePreview' : 'ReadingView');
export interface ViewPosition { selection: { anchor: number; head: number }; scrollTop?: number; scrollLeft?: number; scrollAnchor?: { position: number; offset: number }; topOffset?: number }
