// Included before every upstream source file when the engine is compiled to
// WebAssembly (engine/cxx). What x86 Linux has and Emscripten lacks:
// half-float conversions, the timestamp counter, denormal flushing, and
// lazily committed, zeroed address space.
#pragma once
#include <immintrin.h>
#include <cstdint>
#include <cstring>
// Vectorised half<->float (Giesen), 4 lanes at a time.
static inline __m128 app_ph4(__m128i h) {
  const v128_t x = (v128_t)h;                                  // u32 lanes
  const v128_t em = wasm_i32x4_shl(wasm_v128_and(x, wasm_i32x4_splat(0x7fff)), 13);
  const v128_t sc = wasm_f32x4_mul(em, wasm_i32x4_splat((254 - 15) << 23));
  const v128_t inf = wasm_v128_and(wasm_f32x4_ge(sc, wasm_f32x4_splat(65536.f)), wasm_i32x4_splat(255 << 23));
  const v128_t sg = wasm_i32x4_shl(wasm_v128_and(x, wasm_i32x4_splat(0x8000)), 16);
  return (__m128)wasm_v128_or(wasm_v128_or(sc, inf), sg);
}
static inline __m256 app_cvtph_ps(__m128i h) {
  return _mm256_set_m128(app_ph4((__m128i)wasm_u32x4_extend_high_u16x8((v128_t)h)), app_ph4((__m128i)wasm_u32x4_extend_low_u16x8((v128_t)h)));
}
static inline v128_t app_ps4(__m128 f) {                        // round to nearest even
  v128_t x = (v128_t)f;
  const v128_t s = wasm_v128_and(x, wasm_i32x4_splat(0x80000000)); x = wasm_v128_xor(x, s);
  const v128_t big = wasm_u32x4_ge(x, wasm_i32x4_splat((127 + 16) << 23)), nan = wasm_u32x4_gt(x, wasm_i32x4_splat(255 << 23));
  const v128_t small = wasm_u32x4_lt(x, wasm_i32x4_splat(113 << 23)), magic = wasm_i32x4_splat(126 << 23);
  const v128_t den = wasm_i32x4_sub(wasm_f32x4_add(x, magic), magic);
  const v128_t odd = wasm_v128_and(wasm_u32x4_shr(x, 13), wasm_i32x4_splat(1));
  const v128_t nrm = wasm_u32x4_shr(wasm_i32x4_add(wasm_i32x4_add(x, wasm_i32x4_splat(int((unsigned)(15 - 127) << 23) + 0xfff)), odd), 13);
  v128_t r = wasm_v128_bitselect(den, nrm, small);
  r = wasm_v128_bitselect(wasm_v128_bitselect(wasm_i32x4_splat(0x7e00), wasm_i32x4_splat(0x7c00), nan), r, big);
  return wasm_v128_or(r, wasm_u32x4_shr(s, 16));
}
static inline __m128i app_cvtps_ph(__m256 v) {
  return (__m128i)wasm_u16x8_narrow_i32x4(app_ps4(_mm256_castps256_ps128(v)), app_ps4(_mm256_extractf128_ps(v, 1)));
}
#define _mm256_cvtph_ps(x) app_cvtph_ps(x)
#define _mm256_cvtps_ph(x, r) app_cvtps_ph(x)
static inline float _cvtsh_ss(unsigned short h) { return _mm_cvtss_f32(app_ph4((__m128i)wasm_i32x4_splat(h))); }
static inline unsigned short _cvtss_sh_(float f) { return (unsigned short)wasm_u32x4_extract_lane(app_ps4((__m128)wasm_f32x4_splat(f)), 0); }
#define _cvtss_sh(f, r) _cvtss_sh_(f)
#define __F16C__ 1
#include <emscripten.h>
#include <sys/mman.h>
#include <unistd.h>

static inline unsigned long long __rdtsc() { return 0; }  // profiling only
// WebAssembly has no flush-to-zero mode; denormals keep their value.
#define _MM_SET_FLUSH_ZERO_MODE(x) ((void)0)
#define _MM_SET_DENORMALS_ZERO_MODE(x) ((void)0)

// Emscripten's mmap allocates and clears, which commits every page. The
// planner reserves tables far larger than it touches, so take new memory
// from the end of the heap: it is zero, and the browser commits it on use.
inline size_t riffle_mapped = 0;
extern "C" inline EMSCRIPTEN_KEEPALIVE size_t riffle_mapped_bytes() { return riffle_mapped; }
static inline void* riffle_mmap(size_t n) {
  constexpr size_t page = 65536;
  if (n > size_t(-1) - 4 * page) return MAP_FAILED;
  const size_t room = (n + 2 * page - 1) / page * page;
  void* p = sbrk(static_cast<intptr_t>(room));
  if (p == reinterpret_cast<void*>(-1)) return MAP_FAILED;
  riffle_mapped += room;
  return reinterpret_cast<void*>((reinterpret_cast<uintptr_t>(p) + page - 1) / page * page);
}
#define mmap(addr, n, prot, flags, fd, off) riffle_mmap(n)
#define munmap(p, n) ((void)(p), (void)(n), 0)
// Linux drops the pages, which then read as zero; Emscripten does nothing.
static inline int riffle_madvise(void* p, size_t n, int what) {
  if (what == MADV_DONTNEED) std::memset(p, 0, n);
  return 0;
}
#define madvise(p, n, what) riffle_madvise(p, n, what)
