//! The PCM callback owns the ring consumer. It never takes the engine lock,
//! allocates, or waits for the decoder. Counters are independent observations.
use super::{Diagnostics, MASTER_ATTENUATION};
use ringbuf::HeapConsumer;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, AtomicU8, Ordering::Relaxed};

#[derive(Default)]
pub(super) struct Output {
    pub volume: AtomicU8,
    pub muted: AtomicBool,
    callbacks: AtomicU64,
    samples: AtomicU64,
    non_silent: AtomicU64,
    peak: AtomicU32,
    played: AtomicU64,
    missing: AtomicU64,
    underruns: AtomicU64,
    buffered: AtomicU64,
}

impl Output {
    pub fn new() -> Self {
        Self {
            volume: 50.into(),
            ..Self::default()
        }
    }

    // Called between streams, after the previous consumer has been dropped.
    // Top-level totals span reconnects, timing belongs to one sample rate.
    pub fn reset_clock(&self) {
        for counter in [&self.played, &self.missing, &self.underruns, &self.buffered] {
            counter.store(0, Relaxed);
        }
    }

    pub fn fill(&self, data: &mut [f32], consumer: &mut HeapConsumer<f32>, timed: bool) {
        let gain = if self.muted.load(Relaxed) {
            0.0
        } else {
            f32::from(self.volume.load(Relaxed)) / 100.0 * MASTER_ATTENUATION
        };
        let count = consumer.pop_slice(data);
        data[count..].fill(0.0);
        let mut peak = 0.0_f32;
        let mut non_silent = 0;
        for sample in &mut data[..count] {
            *sample *= gain;
            peak = peak.max(sample.abs());
            non_silent += u64::from(sample.abs() > 1e-7);
        }
        self.callbacks.fetch_add(1, Relaxed);
        self.samples.fetch_add(data.len() as u64, Relaxed);
        self.non_silent.fetch_add(non_silent, Relaxed);
        // Non-negative finite floats and +infinity sort by their bit pattern.
        self.peak.fetch_max(peak.to_bits(), Relaxed);
        if timed {
            self.played.fetch_add(count as u64, Relaxed);
            if count < data.len() {
                self.missing.fetch_add((data.len() - count) as u64, Relaxed);
                self.underruns.fetch_add(1, Relaxed);
            }
            self.buffered.store(consumer.len() as u64, Relaxed);
        }
    }

    pub fn snapshot(&self, d: &mut Diagnostics) {
        d.output_callbacks = self.callbacks.load(Relaxed);
        d.output_samples = self.samples.load(Relaxed);
        d.non_silent_samples = self.non_silent.load(Relaxed);
        d.peak = f32::from_bits(self.peak.load(Relaxed));
        let t = &mut d.timing;
        let rate = f64::from(t.output_sample_rate) * t.output_channels as f64;
        if rate > 0.0 {
            t.underrun_callbacks = self.underruns.load(Relaxed);
            t.underrun_samples = self.missing.load(Relaxed);
            t.underrun_seconds = t.underrun_samples as f64 / rate;
            t.played_audio_seconds = self.played.load(Relaxed) as f64 / rate;
            t.device_seconds = t.played_audio_seconds + t.underrun_seconds;
            t.pcm_buffer_seconds = self.buffered.load(Relaxed) as f64 / rate;
        }
    }
}
