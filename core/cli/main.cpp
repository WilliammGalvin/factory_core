#include <api/serialize.hpp>

#include "arguments.hpp"

#include <iostream>
#include <string_view>
#include <vector>

namespace {

void print_usage(std::ostream &output) {
  output << "Usage: factory_cli --layout-json <schematic-json>\n"
            "       factory_cli --help\n";
}

} // namespace

int main(int argc, char **argv) {
  std::vector<std::string_view> values;
  values.reserve(static_cast<std::size_t>(argc > 1 ? argc - 1 : 0));
  for (int i = 1; i < argc; ++i)
    values.emplace_back(argv[i]);

  const factory::cli::argument_result parsed_arguments =
      factory::cli::parse_arguments(values);
  if (!parsed_arguments.value) {
    std::cerr << "error: " << parsed_arguments.error << '\n';
    print_usage(std::cerr);
    return 2;
  }
  
  if (parsed_arguments.value->show_help) {
    print_usage(std::cout);
    return 0;
  }

  const factory::parse_result<factory::schematic> parsed_schematic =
      factory::parse_schematic(*parsed_arguments.value->layout_json);
  if (!parsed_schematic.value) {
    for (const factory::diagnostic &issue : parsed_schematic.diagnostics)
      std::cerr << "error: " << issue.path << ": " << issue.message << '\n';
    return 2;
  }

  std::cout << "Schematic parsed: " << parsed_schematic.value->blocks.size()
            << " blocks, " << parsed_schematic.value->connections.size()
            << " connections.\n";
  std::cerr << "error: simulation execution is not implemented yet\n";
  return 3;
}
