#include "arguments.hpp"

namespace factory::cli {

argument_result parse_arguments(const std::vector<std::string_view> &values) {
  arguments result;
  for (std::size_t i = 0; i < values.size(); ++i) {
    if (values[i] == "--help" || values[i] == "-h") {
      result.show_help = true;
      continue;
    }

    if (values[i] != "--layout-json")
      return {{}, "unknown argument: " + std::string(values[i])};

    if (result.layout_json)
      return {{}, "--layout-json may only be specified once"};

    if (i + 1 >= values.size())
      return {{}, "--layout-json requires a JSON value"};

    result.layout_json = std::string(values[++i]);
  }

  if (!result.show_help && !result.layout_json)
    return {{}, "missing required argument: --layout-json"};

  if (result.show_help && result.layout_json)
    return {{}, "--help cannot be combined with --layout-json"};

  return {std::move(result), {}};
}

} // namespace factory::cli
