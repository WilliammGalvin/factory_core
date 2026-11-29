#include <api/serialize.hpp>

#include <arguments.hpp>

#include <cstdlib>
#include <iostream>
#include <string_view>
#include <vector>

namespace {

void require(bool condition, std::string_view message) {
  if (!condition) {
    std::cerr << "test failed: " << message << '\n';
    std::exit(EXIT_FAILURE);
  }
}

constexpr std::string_view valid_schematic = R"json({
  "schemaVersion": "1.0",
  "grid": {"columns": 128, "rows": 128, "coordinateSystem": "zero-based"},
  "blocks": [
    {
      "id": "source",
      "name": "Source",
      "position": {"column": 0, "row": 1},
      "config": {"capacityPerMinute": 42.5, "enabled": true}
    },
    {
      "id": "sink",
      "name": "Sink",
      "position": {"column": 127, "row": 126},
      "config": {"capacityPerMinute": 0, "enabled": false}
    }
  ],
  "connections": [{"id": "wire-1", "from": "source", "to": "sink"}]
})json";

} // namespace

int main() {
  const factory::parse_result<factory::schematic> parsed =
      factory::parse_schematic(valid_schematic);
  require(parsed.value.has_value(), "valid schematic parses");
  require(parsed.diagnostics.empty(), "valid schematic has no diagnostics");
  require(parsed.value->blocks.size() == 2, "blocks are parsed");
  require(parsed.value->blocks[0].position.column == 0,
          "zero-based block columns are preserved");
  require(parsed.value->blocks[0].config.capacity_per_minute == 42.5,
          "block configuration is parsed");
  require(!parsed.value->blocks[1].config.enabled,
          "false block configuration is preserved");
  require(parsed.value->connections.size() == 1, "connections are parsed");
  require(parsed.value->connections[0].from == "source" &&
              parsed.value->connections[0].to == "sink",
          "connection direction is preserved");

  const auto invalid = factory::parse_schematic(
      R"json({"schemaVersion":"1.0","grid":{"columns":128,"rows":128,"coordinateSystem":"zero-based"},"blocks":[{"id":"a","name":"A","position":{"column":128,"row":0},"config":{"capacityPerMinute":1,"enabled":true}}],"connections":[]})json");
  require(!invalid.value.has_value(), "out-of-range position is rejected");
  require(!invalid.diagnostics.empty(), "invalid input has a diagnostic");
  require(invalid.diagnostics.front().path == "$.blocks[0].position.column",
          "validation diagnostic identifies the invalid field");

  const auto duplicate_id = factory::parse_schematic(
      R"json({"schemaVersion":"1.0","grid":{"columns":128,"rows":128,"coordinateSystem":"zero-based"},"blocks":[{"id":"a","name":"A","position":{"column":0,"row":0},"config":{"capacityPerMinute":1,"enabled":true}},{"id":"a","name":"B","position":{"column":1,"row":0},"config":{"capacityPerMinute":1,"enabled":true}}],"connections":[]})json");
  require(!duplicate_id.value.has_value(), "duplicate block IDs are rejected");

  const auto missing_endpoint = factory::parse_schematic(
      R"json({"schemaVersion":"1.0","grid":{"columns":128,"rows":128,"coordinateSystem":"zero-based"},"blocks":[],"connections":[{"id":"wire","from":"missing","to":"other"}]})json");
  require(!missing_endpoint.value.has_value(),
          "connections to unknown blocks are rejected");

  const auto bad_json = factory::parse_schematic("{");
  require(!bad_json.value.has_value(), "malformed JSON is rejected");

  const auto cli_arguments =
      factory::cli::parse_arguments({"--layout-json", valid_schematic});
  require(cli_arguments.value.has_value(), "CLI accepts layout JSON");
  require(cli_arguments.value->layout_json == valid_schematic,
          "CLI preserves the full JSON argument");

  const auto missing_cli_value =
      factory::cli::parse_arguments({"--layout-json"});
  require(!missing_cli_value.value.has_value(),
          "CLI rejects a missing layout value");

  const auto unknown_cli_argument =
      factory::cli::parse_arguments({"--unknown"});
  require(!unknown_cli_argument.value.has_value(),
          "CLI rejects unknown arguments");
}
