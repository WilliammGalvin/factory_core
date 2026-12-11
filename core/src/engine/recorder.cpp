#include <engine/recorder.hpp>

#include <type_traits>
#include <variant>

namespace factory::engine {

void recorder::on_record(const factory::log_record &record) {
  factory::log_record stamped = record;
  stamped.seq = _next_seq;
  ++_next_seq;

  update_accumulators(stamped);
  if (_options.keep_log) {
    _log.push_back(stamped);
  }
  if (_options.downstream != nullptr) {
    _options.downstream->on_record(stamped);
  }
}

std::vector<factory::log_record> recorder::drain_log() {
  std::vector<factory::log_record> drained;
  drained.swap(_log);
  return drained;
}

const stock_series *
recorder::find_series(const buffer_id &buffer,
                      const item_id &item) const noexcept {
  for (const stock_series &series : _series) {
    if (series.buffer == buffer && series.item == item) {
      return &series;
    }
  }
  return nullptr;
}

stock_series &recorder::series_for(const buffer_id &buffer,
                                   const item_id &item) {
  for (stock_series &series : _series) {
    if (series.buffer == buffer && series.item == item) {
      return series;
    }
  }
  _series.push_back(stock_series{buffer, item, {}});
  return _series.back();
}

void recorder::update_accumulators(const factory::log_record &record) {
  std::visit(
      [this, &record](const auto &payload) {
        using payload_t = std::decay_t<decltype(payload)>;

        if constexpr (std::is_same_v<payload_t, factory::order_released>) {
          ++_counts.orders_released;
        } else if constexpr (std::is_same_v<payload_t,
                                            factory::order_completed>) {
          ++_counts.orders_completed;
          if (payload.late) {
            ++_counts.orders_late;
          }
        } else if constexpr (std::is_same_v<payload_t,
                                            factory::order_cancelled>) {
          ++_counts.orders_cancelled;
        } else if constexpr (std::is_same_v<payload_t,
                                            factory::job_created>) {
          ++_counts.jobs_created;
        } else if constexpr (std::is_same_v<payload_t, factory::job_moved>) {
          ++_counts.jobs_moved;
        } else if constexpr (std::is_same_v<payload_t,
                                            factory::step_started>) {
          ++_counts.steps_started;
        } else if constexpr (std::is_same_v<payload_t,
                                            factory::step_finished>) {
          ++_counts.steps_finished;
          _counts.good_quantity += payload.good;
          _counts.scrap_quantity += payload.scrap;
        } else if constexpr (std::is_same_v<payload_t,
                                            factory::step_interrupted>) {
          ++_counts.steps_interrupted;
        } else if constexpr (std::is_same_v<payload_t,
                                            factory::resource_failed>) {
          ++_counts.resource_failures;
        } else if constexpr (std::is_same_v<payload_t,
                                            factory::resource_repaired>) {
          ++_counts.resource_repairs;
        } else if constexpr (std::is_same_v<payload_t,
                                            factory::resource_shift>) {
          ++_counts.resource_shifts;
        } else if constexpr (std::is_same_v<payload_t,
                                            factory::stock_changed>) {
          ++_counts.stock_changes;
          // The series tracks the absolute level carried by the record,
          // not a running sum of deltas.
          series_for(payload.buffer, payload.item)
              .points.push_back(stock_point{record.time, payload.level});
        } else { // factory::stock_out
          ++_counts.stockout_events;
        }
      },
      record.paylod);
}

} // namespace factory::engine
