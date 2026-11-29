#pragma once

#include <cstdint>
#include <string>
#include <vector>

namespace factory {

struct schematic_position {
  std::int32_t column{0};
  std::int32_t row{0};
};

struct schematic_block_config {
  double capacity_per_minute{60.0};
  bool enabled{true};
};

struct schematic_block {
  std::string id;
  std::string name;
  schematic_position position;
  schematic_block_config config;
};

struct schematic_connection {
  std::string id;
  std::string from;
  std::string to;
};

struct schematic {
  std::string schema_version{"1.0"};
  std::int32_t columns{128};
  std::int32_t rows{128};
  std::string coordinate_system{"zero-based"};
  std::vector<schematic_block> blocks;
  std::vector<schematic_connection> connections;
};

} // namespace factory
