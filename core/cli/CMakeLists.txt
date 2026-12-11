add_library(factory_cli_arguments STATIC arguments.cpp)
target_include_directories(factory_cli_arguments PUBLIC ${CMAKE_CURRENT_SOURCE_DIR})
target_compile_features(factory_cli_arguments PUBLIC cxx_std_20)

add_executable(factory_cli main.cpp)
target_link_libraries(factory_cli PRIVATE factory::core factory_engine factory_cli_arguments)
