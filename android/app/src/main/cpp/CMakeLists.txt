cmake_minimum_required(VERSION 3.18.1)
project(tysc_native CXX)

# libnode.so comes from nodejs-mobile (Node.js 18 for Android). The CI downloads it into src/main/jniLibs/<abi>/ (android/README.md).
set(NODE_LIB "${CMAKE_CURRENT_SOURCE_DIR}/../jniLibs/${ANDROID_ABI}/libnode.so")
if(NOT EXISTS "${NODE_LIB}")
    message(FATAL_ERROR "Missing ${NODE_LIB}")
endif()
add_library(node SHARED IMPORTED)
set_target_properties(node PROPERTIES IMPORTED_LOCATION "${NODE_LIB}")

add_library(tysc_native SHARED tysc_native.cpp)
target_compile_options(tysc_native PRIVATE -Wall -Wextra)
target_link_libraries(tysc_native node log)
