//! Decoder-owned scratch space. Decoder packets may span multiple fixed-size
//! blocks. A change of format discards only the unfinished block and filter tail.
use super::{EngineError, PlaybackTiming, BASE_FRAME_SIZE};
use rubato::{FftFixedInOut, Resampler};
use symphonia::core::audio::{AudioBufferRef, SampleBuffer};

#[derive(Default)]
pub(super) struct Pcm {
    rate: usize,
    input: Vec<Vec<f32>>,
    decoded: Option<SampleBuffer<f32>>,
    resampler: Option<FftFixedInOut<f32>>,
    resampled: Vec<Vec<f32>>,
    block_frames: usize,
    pub samples: Vec<f32>,
    pub mono: Vec<f32>,
}

impl Pcm {
    pub fn decode(
        &mut self,
        decoded: AudioBufferRef<'_>,
        output_rate: usize,
    ) -> Result<(), EngineError> {
        let spec = *decoded.spec();
        let channels = spec.channels.count();
        let rate = spec.rate as usize;
        if rate == 0 || channels == 0 {
            return Err(EngineError::Decoder("Invalid decoded audio format".into()));
        }
        if self.rate != rate || self.input.len() != channels {
            self.resampler = if rate != output_rate {
                Some(
                    FftFixedInOut::new(rate, output_rate, BASE_FRAME_SIZE, channels)
                        .map_err(|e| EngineError::Resampler(e.to_string()))?,
                )
            } else {
                None
            };
            self.rate = rate;
            self.input = vec![Vec::new(); channels];
            self.block_frames = self
                .resampler
                .as_ref()
                .map_or(BASE_FRAME_SIZE, Resampler::input_frames_next);
            self.resampled = self
                .resampler
                .as_ref()
                .map(Resampler::output_buffer_allocate)
                .unwrap_or_default();
        }

        // Symphonia reports frame counts on AudioBufferRef and sample counts
        // on the interleaved destination. Compare in samples, including channels.
        if self
            .decoded
            .as_ref()
            .is_none_or(|b| b.capacity() < decoded.frames() * channels)
        {
            self.decoded = Some(SampleBuffer::new(decoded.capacity() as u64, spec));
        }
        let scratch = self.decoded.as_mut().unwrap();
        scratch.copy_interleaved_ref(decoded);
        for frame in scratch.samples().chunks_exact(channels) {
            for (channel, sample) in self.input.iter_mut().zip(frame) {
                channel.push(*sample);
            }
        }
        Ok(())
    }

    pub fn next_block(&mut self, output_channels: usize) -> Result<bool, EngineError> {
        if self.input[0].len() < self.block_frames {
            return Ok(false);
        }
        let (planes, frames) = if let Some(resampler) = &mut self.resampler {
            let slices: Vec<_> = self
                .input
                .iter()
                .map(|ch| &ch[..self.block_frames])
                .collect();
            resampler
                .process_into_buffer(&slices, &mut self.resampled, None)
                .map_err(|e| EngineError::Resampler(e.to_string()))?;
            (&self.resampled, self.resampled[0].len())
        } else {
            (&self.input, self.block_frames)
        };

        // Preserve the original channel policy. Duplicate the last input when
        // upmixing (including mono to stereo), ignore extra inputs otherwise.
        self.samples.clear();
        self.mono.resize(frames, 0.0);
        for (frame, mono) in self.mono.iter_mut().enumerate() {
            let mut sum = 0.;
            for channel in 0..output_channels {
                let sample = planes[channel.min(planes.len() - 1)][frame];
                self.samples.push(sample);
                sum += sample;
            }
            *mono = sum / output_channels as f32;
        }
        for channel in &mut self.input {
            channel.drain(..self.block_frames);
        }
        Ok(true)
    }

    pub fn record_timing(&self, t: &mut PlaybackTiming, output_rate: usize) {
        t.resampler_input_seconds += self.block_frames as f64 / self.rate as f64;
        t.generated_output_seconds += self.mono.len() as f64 / output_rate as f64;
        t.input_buffer_seconds = self.input[0].len() as f64 / self.rate as f64;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use symphonia::core::audio::{AsAudioBufferRef, AudioBuffer, Layout, Signal, SignalSpec};

    fn packet(layout: Layout, frames: usize) -> AudioBuffer<f32> {
        let mut block = AudioBuffer::new(frames as u64, SignalSpec::new_with_layout(48000, layout));
        block.render_silence(None);
        block.chan_mut(0).fill(0.5);
        block
    }

    #[test]
    fn changing_channels_resets_partial_block_and_grows_interleaved_storage() {
        let mut pcm = Pcm::default();
        let mono = packet(Layout::Mono, BASE_FRAME_SIZE + 1);
        pcm.decode(mono.as_audio_buffer_ref(), 48000).unwrap();
        assert!(pcm.next_block(2).unwrap());
        assert_eq!(&pcm.samples[..2], &[0.5, 0.5]);
        assert!(!pcm.next_block(2).unwrap());
        let stereo = packet(Layout::Stereo, BASE_FRAME_SIZE);
        pcm.decode(stereo.as_audio_buffer_ref(), 48000).unwrap();
        assert!(pcm.next_block(2).unwrap());
        assert_eq!(&pcm.samples[..2], &[0.5, 0.]);
        assert_eq!(pcm.mono[0], 0.25);
        assert!(pcm.input[0].is_empty());
        let larger = packet(Layout::Stereo, BASE_FRAME_SIZE * 2);
        pcm.decode(larger.as_audio_buffer_ref(), 48000).unwrap();
        assert!(pcm.next_block(2).unwrap());
        assert!(pcm.next_block(2).unwrap());
        assert!(!pcm.next_block(2).unwrap());
    }
}
