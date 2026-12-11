#pragma once

#include <api/simulator.hpp>
#include <cstdint>
#include <model/ids.hpp>
#include <model/log.hpp>
#include <model/time.hpp>
#include <vector>

namespace factory::engine {

struct stock_point {
  time::tick time{0};
  std::int64_t level{0};
};

// Absolute stock levels observed for one (buffer, item) pair, in the order
// the stock_changed records arrived.
struct stock_series {
  buffer_id buffer;
  item_id item;
  std::vector<stock_point> points;
};

struct record_counts {
  std::uint64_t orders_released{0};
  std::uint64_t orders_completed{0};
  std::uint64_t orders_late{0};
  std::uint64_t orders_cancelled{0};
  std::uint64_t jobs_created{0};
  std::uint64_t jobs_moved{0};
  std::uint64_t steps_started{0};
  std::uint64_t steps_finished{0};
  std::int64_t good_quantity{0};
  std::int64_t scrap_quantity{0};
  std::uint64_t steps_interrupted{0};
  std::uint64_t resource_failures{0};
  std::uint64_t resource_repairs{0};
  std::uint64_t resource_shifts{0};
  std::uint64_t stock_changes{0};
  std::uint64_t stockout_events{0};
};

struct recorder_options {
  bool keep_log{true};
  factory::event_sink *downstream{nullptr};
};

// event_sink that stamps, optionally stores, forwards, and summarises
// every record it receives.
//
// - seq is assigned by the recorder, starting at 0 and strictly
//   increasing by one per record; any seq on the incoming record is
//   overwritten. The stamped record is the one stored and forwarded.
// - Every record is forwarded to the downstream sink (if any), in
//   arrival order, after the recorder's own storage/accumulators have
//   been updated with it.
// - When keep_log is false no record storage is retained at all; only
//   the online accumulators (counts and per-(buffer, item) stock series
//   built from stock_changed absolute levels) are kept, so drain_log()
//   returns empty while the accumulators still reflect every record.
// - Series are kept in first-seen order (a vector searched linearly), so
//   nothing here depends on unordered-container iteration order.
class recorder final : public factory::event_sink {
public:
  explicit recorder(recorder_options options = {}) : _options(options) {}

  void on_record(const factory::log_record &record) override;

  // Stored records in arrival order, removed from the recorder. Always
  // empty when keep_log is false. Draining does not reset the seq
  // counter: the next record continues the strictly increasing sequence.
  [[nodiscard]] std::vector<factory::log_record> drain_log();

  [[nodiscard]] const std::vector<factory::log_record> &log() const noexcept {
    return _log;
  }
  [[nodiscard]] bool keep_log() const noexcept { return _options.keep_log; }
  // Seq the next received record will be stamped with.
  [[nodiscard]] std::uint64_t next_seq() const noexcept { return _next_seq; }

  [[nodiscard]] const std::vector<stock_series> &series() const noexcept {
    return _series;
  }
  [[nodiscard]] const stock_series *
  find_series(const buffer_id &buffer, const item_id &item) const noexcept;
  [[nodiscard]] const record_counts &counts() const noexcept {
    return _counts;
  }

private:
  void update_accumulators(const factory::log_record &record);
  stock_series &series_for(const buffer_id &buffer, const item_id &item);

  recorder_options _options;
  std::vector<factory::log_record> _log;
  std::uint64_t _next_seq{0};
  std::vector<stock_series> _series;
  record_counts _counts{};
};

} // namespace factory::engine
